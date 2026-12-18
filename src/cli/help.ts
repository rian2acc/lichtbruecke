export const VERSION = '1.0.0'

export const HELP = `Lichtbrücke ${VERSION} — Offline-Datentransfer über Licht und lokales WLAN

Verwendung:
  lichtbruecke                     öffnet ein Menü (einfach doppelklicken)
  lichtbruecke send <datei> [--ascii|--blocks] [--fps 8] [--once]
  lichtbruecke send --text "Nachricht" [--ascii|--blocks] [--fps 8] [--once]
  lichtbruecke funk <datei> [--port 8787] [--out received] [--host IP] [--no-qr]
  lichtbruecke --help
  lichtbruecke --version

Befehle:
  send    Zeigt die Datei als Folge von QR-Codes im Terminal.
          Das Handy scannt sie in der Lichtbrücke-App (Licht → Empfangen).
          --ascii   reines ASCII-Raster (## und Leerzeichen), braucht ein hohes Terminal
          --blocks  farbige Halbblöcke, dichter und für kleinere Terminals
          --fps N   Bilder pro Sekunde (1–20, Standard 8)
          --once    nur den ersten Rahmen ausgeben und beenden
          --text    kurze Nachricht statt einer Datei senden

  funk    Startet die lokale Funkbrücke. Das Handy öffnet die angezeigte
          Adresse oder scannt den QR-Code. Große Dateien laufen über WLAN.
          --port N  Port (Standard 8787)
          --out DIR Ordner für Dateien vom Handy (Standard received)
          --host IP lokale Adresse, die im QR-Code erscheint
          --no-qr   keinen QR-Code im Terminal zeigen

Beispiele:
  lichtbruecke send foto.jpg
  lichtbruecke send foto.jpg --ascii --fps 6
  lichtbruecke send --text "Hallo vom PC"
  lichtbruecke funk video.mp4
`
