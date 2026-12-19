#!/usr/bin/env bash
# KioskSign — Linux kurulumu (Ubuntu / Debian / Linux Mint / Raspberry Pi OS)
#
# Yayın kullanıcısı olarak (sudo OLMADAN) çalıştırın:
#   bash scripts/linux/install.sh            # systemd kullanıcı servisi (varsayılan)
#   bash scripts/linux/install.sh --desktop  # alternatif: masaüstü oturumu otomatik başlatma (.desktop)
#
# Ne yapar:
#   1) Gerekli sistem paketlerini önerir/kurar (python3-venv, ffmpeg, tarayıcı)
#   2) .venv sanal ortamı + Python bağımlılıkları
#   3) systemd --user servisi "kiosksign" (çökerse 5 sn'de yeniden başlar) VEYA ~/.config/autostart girdisi
#   4) GNOME'da ekran kararması/kilidi ve bildirim balonlarını kapatır
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MODE="systemd"
[[ "${1:-}" == "--desktop" ]] && MODE="desktop"
cd "$ROOT"
echo "Proje klasörü: $ROOT"

if [[ $EUID -eq 0 ]]; then
  echo "Bu betiği root olarak değil, yayın ekranında oturum açan kullanıcı olarak çalıştırın." >&2
  exit 1
fi

# --- sistem paketleri
need=()
python3 -c "import venv, ensurepip" 2>/dev/null || need+=(python3-venv python3-pip)
command -v ffmpeg >/dev/null || need+=(ffmpeg)
if ! command -v google-chrome-stable >/dev/null && ! command -v google-chrome >/dev/null \
   && ! command -v chromium >/dev/null && ! command -v chromium-browser >/dev/null; then
  need+=(chromium)
fi
if ((${#need[@]})); then
  echo "Eksik paketler: ${need[*]}"
  if command -v apt-get >/dev/null; then
    sudo apt-get update && sudo apt-get install -y "${need[@]}" || {
      echo "Paketler otomatik kurulamadı; elle kurun: sudo apt install ${need[*]}" >&2; }
  else
    echo "Lütfen bu paketleri dağıtımınızın paket yöneticisiyle kurun: ${need[*]}" >&2
  fi
fi

# --- sanal ortam
[[ -x .venv/bin/python ]] || python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip >/dev/null
.venv/bin/python -m pip install -r requirements.txt
PY="$ROOT/.venv/bin/python"

# --- otomatik başlatma
if [[ "$MODE" == "systemd" ]]; then
  mkdir -p ~/.config/systemd/user
  sed -e "s#@ROOT@#$ROOT#g" -e "s#@PY@#$PY#g" scripts/linux/kiosksign.service > ~/.config/systemd/user/kiosksign.service
  systemctl --user daemon-reload
  systemctl --user enable kiosksign.service
  rm -f ~/.config/autostart/kiosksign.desktop
  echo "systemd kullanıcı servisi kuruldu: ~/.config/systemd/user/kiosksign.service"
else
  mkdir -p ~/.config/autostart
  cat > ~/.config/autostart/kiosksign.desktop <<EOF
[Desktop Entry]
Type=Application
Name=KioskSign
Comment=Dijital tabela sunucusu + tam ekran oynatıcı
Exec=$PY $ROOT/launcher.py
Path=$ROOT
X-GNOME-Autostart-enabled=true
X-GNOME-Autostart-Delay=5
Terminal=false
EOF
  systemctl --user disable kiosksign.service 2>/dev/null || true
  echo "Oturum açılınca başlatma girdisi kuruldu: ~/.config/autostart/kiosksign.desktop"
fi

# --- GNOME: ekran kararmasın, kilitlenmesin, bildirim balonu çıkmasın
if command -v gsettings >/dev/null; then
  gsettings set org.gnome.desktop.session idle-delay 0 2>/dev/null || true
  gsettings set org.gnome.desktop.screensaver lock-enabled false 2>/dev/null || true
  gsettings set org.gnome.desktop.screensaver idle-activation-enabled false 2>/dev/null || true
  gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing' 2>/dev/null || true
  gsettings set org.gnome.desktop.notifications show-banners false 2>/dev/null || true
  echo "GNOME güç/ekran koruyucu/bildirim ayarları yapıldı."
fi

PORT=$("$PY" -c "import json;print(json.load(open('config.json',encoding='utf-8-sig')).get('port',8080))")
if command -v ufw >/dev/null && sudo -n true 2>/dev/null; then
  sudo ufw allow "$PORT"/tcp >/dev/null || true
  sudo ufw allow 5353/udp >/dev/null || true
fi

cat <<EOF

KURULUM TAMAM.
  Şimdi başlat   : systemctl --user start kiosksign     (desktop modunda: oturumu kapatıp açın)
  Durum / log    : systemctl --user status kiosksign  |  journalctl --user -u kiosksign -f
  Durdur         : systemctl --user stop kiosksign
  Elle test      : $PY launcher.py

ÖNEMLİ: Açılışta şifresiz masaüstüne gelmek için otomatik oturum açmayı etkinleştirin
(README > Linux > Otomatik oturum açma). Güvenlik duvarı (ufw) açıksa:
  sudo ufw allow $PORT/tcp && sudo ufw allow 5353/udp
EOF
