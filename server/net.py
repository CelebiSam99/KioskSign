"""Yerel IP tespiti ve mDNS (http://yayin.local) yayını."""
import logging
import socket
import threading

import psutil

log = logging.getLogger("kiosksign")


def _primary_ip():
    """Varsayılan rotanın IP'si (paket gönderilmez; internet gerekmez, yalnızca rota)."""
    for target in ("10.255.255.255", "192.168.255.255", "8.8.8.8"):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect((target, 1))
            ip = s.getsockname()[0]
            if not ip.startswith("127."):
                return ip
        except OSError:
            pass
        finally:
            s.close()
    return None


def get_ips():
    """Bu makinenin kullanılabilir IPv4 adresleri (birincil adres ilk sırada)."""
    ips = []
    try:
        stats = psutil.net_if_stats()
        for name, addrs in psutil.net_if_addrs().items():
            if name in stats and not stats[name].isup:
                continue
            for a in addrs:
                if a.family == socket.AF_INET:
                    ip = a.address
                    if ip.startswith("127.") or ip.startswith("169.254."):
                        continue
                    ips.append(ip)
    except Exception as exc:
        log.debug("Arayüzler okunamadı: %s", exc)
    primary = _primary_ip()
    if primary:
        ips = [primary] + [i for i in ips if i != primary]
    seen, out = set(), []
    for i in ips:
        if i not in seen:
            seen.add(i)
            out.append(i)
    return out


class MDNS:
    """zeroconf ile <hostname>.local adını ve _http._tcp servisini yayınlar.
    IP değişirse (DHCP) kayıt 30 sn içinde güncellenir."""

    def __init__(self, hostname: str, port: int, enabled: bool = True):
        self.hostname = hostname.strip().lower() or "yayin"
        self.port = port
        self.enabled = enabled
        self.zc = None
        self.info = None
        self.ips = []
        self.error = None
        self._stop = threading.Event()
        self._thread = None

    @property
    def url(self):
        return f"http://{self.hostname}.local:{self.port}"

    def status(self):
        return {"enabled": self.enabled, "active": self.info is not None, "url": self.url,
                "error": self.error}

    def start(self):
        if not self.enabled:
            return
        self._thread = threading.Thread(target=self._run, name="mdns", daemon=True)
        self._thread.start()

    def _build(self, ips):
        from zeroconf import ServiceInfo
        return ServiceInfo(
            "_http._tcp.local.",
            f"Yayin Paneli ({self.hostname})._http._tcp.local.",
            addresses=[socket.inet_aton(i) for i in ips],
            port=self.port,
            properties={"path": "/panel"},
            server=f"{self.hostname}.local.",
        )

    def _run(self):
        try:
            from zeroconf import IPVersion, Zeroconf
        except ImportError:
            self.error = "zeroconf paketi kurulu değil"
            return
        while not self._stop.is_set():
            try:
                ips = get_ips()
                if ips and ips != self.ips:
                    if self.zc is None:
                        self.zc = Zeroconf(ip_version=IPVersion.V4Only)
                    new_info = self._build(ips)
                    if self.info is None:
                        self.zc.register_service(new_info, allow_name_change=True)
                    else:
                        self.zc.update_service(new_info)
                    self.info = new_info
                    if self.ips:
                        log.warning("IP adresi değişti: %s -> %s (mDNS güncellendi)", self.ips, ips)
                    else:
                        log.info("mDNS yayında: %s  (IP: %s)", self.url, ", ".join(ips))
                    self.ips = ips
                    self.error = None
            except Exception as exc:
                self.error = str(exc)
                log.warning("mDNS hatası: %s", exc)
            self._stop.wait(30)

    def stop(self):
        self._stop.set()
        try:
            if self.zc:
                if self.info:
                    self.zc.unregister_service(self.info)
                self.zc.close()
        except Exception:
            pass
