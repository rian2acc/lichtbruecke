# Lichtbrücke

Offline-Datentransfer zwischen Handys und PC. Über Licht, ASCII, Farbkacheln, Prisma, Ton, Morse oder lokales WLAN. Ohne Konto, ohne Cloud, ohne Internet.

- **Web-App (GitHub Pages):** https://rian2acc.github.io/lichtbruecke/
- **Repository:** https://github.com/rian2acc/lichtbruecke
- **PC-Terminal:** Bun + TypeScript

## Was die App kann

Die Web-App läuft auf Handys und PCs. Sie wird einmal geladen und ist danach offline nutzbar (installierbare PWA mit Service Worker).

Auf dem Startbildschirm wählt man:

- **Senden** oder **Empfangen**
- **Licht**, **Turbo**, **Prisma**, **Ton**, **Morse** oder **Funkbrücke**
- **Auf dem PC**: Anleitung und Download des Windows-Programms

### Licht

Der Sender zeigt eine Folge von QR-Codes. Der Empfänger liest sie mit der Kamera. Jeder Rahmen hat eine Nummer und eine Prüfsumme. Fehlende Rahmen werden einfach erneut gesendet, weil die Folge ständig wiederholt wird.

- Geeignet für Text und kleine bis mittlere Dateien.
- Grenze in der App: 6 MB.
- Ungefähre Rate: 4 KB/s (500 Bytes pro Rahmen, 8 Rahmen pro Sekunde).
- Der Startrahmen mit Name und Größe wird alle 24 Datenrahmen wiederholt. Ein später gestarteter Empfänger findet die Datei dadurch in wenigen Sekunden.
- Funktioniert komplett ohne Netzwerk.

Das PC-Terminal zeigt dieselben QR-Rahmen als Text im Terminal:

- `--ascii`: reines ASCII-Raster aus `##` und Leerzeichen. Braucht ein hohes Terminal (mindestens etwa 30 Zeilen, für sinnvolle Datenmengen eher 50–60).
- `--blocks`: farbige Halbblöcke. Dichter und passt auch in ein 80×24-Terminal.
- Ohne Angabe wählt das Terminal automatisch ASCII, wenn es passt, sonst Blöcke.

### Turbo

Ein eigenes Raster aus 92×92 Kacheln. Vier Magenta-Markierungen in den Ecken zeigen der Kamera das Raster. Die Kamera rechnet die Perspektive heraus und liest 5.184 Datenkacheln. Jede Kachel trägt 2 Bit über vier Farben: Schwarz, Weiß, Rot und Cyan. Vier Farbfelder im Bild dienen als Referenz, damit Licht und Kamerafarbe ausgeglichen werden.

- Grenze in der App: 16 MB.
- Ungefähre Rate: 15 KB/s (1.278 Bytes pro Rahmen, 12 Rahmen pro Sekunde; wählbar sind 8, 12 und 16).
- Der Startrahmen wird auch hier alle 24 Datenrahmen eingeschoben.
- Ein **animierter Guide** auf dem Empfänger folgt den vier erkannten Eckmarkierungen und zeigt den Zustand: „Rahmen suchen“, „Rahmen gefunden“ (Markierungen da, Daten noch nicht lesbar) oder „Rahmen erkannt“ (Rahmen lesbar).
- Zusätzlich zum Live-Scannen kann der Empfänger ein **Zeitlupen-Video** vom sendenden Bildschirm laden. Die App spielt das Video ab und liest es Frame für Frame aus.
- Funktioniert komplett ohne Netzwerk.

### Prisma

Der schnellste optische Modus. Ein Raster aus 136×136 Kacheln in acht Farben: Schwarz, Weiß, Rot, Grün, Blau, Cyan, Magenta und Gelb. Jede Kachel steht für drei Bit: Rot, Grün und Blau sind jeweils an oder aus.

- Vier Magenta-Markierungen in den Ecken zeigen der Kamera das Raster, wie bei Turbo.
- Vier kleine Farbtafeln in den Ecken des Codes enthalten alle acht Farben. Der Empfänger liest daraus Schwarz und Weiß je Ecke und gleicht damit Helligkeit, Schatten und Farbstich aus.
- Grenze in der App: 24 MB.
- Ungefähre Rate: ca. 70 KB/s (4.761 Bytes pro Datenrahmen, 15 Rahmen pro Sekunde; wählbar sind 10, 15 und 20). Etwa fünfmal so schnell wie Turbo.
- Der Startrahmen wird auch hier alle 24 Datenrahmen eingeschoben.
- Der Empfänger nutzt denselben animierten Guide wie Turbo und kann auch ein **Zeitlupen-Video** laden.
- Funktioniert komplett ohne Netzwerk.

Prisma braucht mehr Sorgfalt als Turbo: Der Code muss groß und scharf im Kamerabild stehen, die Kamera ruhig und der Bildschirm hell. Das dichte Raster verzeiht wenig Unschärfe. Wenn es hakt, Turbo nehmen.

### Ton

Daten als Ton: Handy A spielt eine Folge von Tonmustern über den Lautsprecher ab, Handy B liest sie mit dem Mikrofon. Ganz ohne Netzwerk, Kamera oder Licht. Für kurze Texte und kleine Dateien bis 32 KB.

- Der Ton nutzt **16-Tonen-FSK**: 16 Töne zwischen 750 Hz und 3560 Hz, aufgeteilt in vier Gruppen mit je vier Tönen. Jeder Takt (26,7 ms) überträgt 8 Bit. Der Empfänger misst nur die Energie der Töne und braucht keine Phase; das macht ihn unempfindlich gegen Lautsprecher-Frequenzgang, Echo und Nachhall.
- Jedes Paket beginnt mit einem Ton-Leader (A-B-A-B), acht festen Prüftakten und einem doppelten Kopf mit Länge, Tempo und CRC16. Danach folgen die Nutzdaten. Der Empfänger findet den Start selbstständig und erkennt das Tempo am Kopf.
- Als Fehlerschutz dient ein **Faltungscode** (K = 7) mit weicher Viterbi-Decodierung und Block-Verwürfelung. Das Tempo „Schnell“ nutzt Rate 3/4 (ca. 27 B/s), „Sicher“ Rate 1/2 (ca. 18 B/s).
- Die App teilt die Datei in Stücke von 1.024 Bytes. Der Sender wiederholt alle Rahmen endlos, der Empfänger kann jederzeit einsteigen.
- Der Empfänger schaltet die Mikrofon-Filter des Browsers ab (Echo, Rauschunterdrückung, automatische Verstärkung), damit der Ton sauber ankommt.
- Funktioniert komplett ohne Netzwerk. Die Geräte sollten etwa 10–20 cm auseinander liegen, der Lautsprecher von Handy A sollte laut sein.

So geht es:

1. Handy A: Senden → Ton → Datei wählen → Tempo wählen → Ton starten.
2. Handy B: Empfangen → Ton → Mikrofon öffnen und Zugriff erlauben.
3. Lautsprecher laut stellen, Geräte nah zusammenhalten. Der Ton wiederholt sich, bis Handy B fertig ist.

### Morse

Daten als Morsezeichen: Handy A zeigt ein großes Kästchen, das zwischen Schwarz und Weiß wechselt. Handy B liest das Kästchen mit der Kamera. Ganz ohne Netzwerk, Mikrofon oder Ton. Gedacht für kurze Texte und kleine Dateien.

- Das Kästchen leuchtet weiß für einen Punkt, länger weiß für einen Strich. Zwischen den Zeichen bleibt es schwarz. Der Empfänger sucht im Kamerabild selbst die blinkende Fläche und mittelt nur diese. Ein Punkt in der Bildmitte hilft beim Zielen.
- Jeder Durchlauf beginnt mit einem Trainingsmuster (`.-.-.-.-.-.-`). Daran misst der Empfänger die Grundzeit und findet den Anfang des Rahmens. Er erkennt das Tempo selbst, am Empfänger muss man nichts einstellen.
- Der Rahmen besteht aus gültigen internationalen Morsezeichen: `=` als Start- und Endmarke, ein Kopf mit Art, Länge und CRC32 und die Nutzdaten. Dateien werden als UTF-8-Name, Typ und Binärdaten übertragen, alles zusammen als Base32.
- Reine Texte nutzen eine **Kurzform**: `=` als Start, danach `T`, fünf Zeichen CRC32 und der Text als Base32, wieder mit `=` abgeschlossen. Name und Dateityp fallen weg. Aus „Hi“ werden so 5 Morse-Wörter statt 23; ein Durchlauf dauert bei „Schnell“ etwa 16 statt 77 Sekunden.
- Drei Tempi: **Langsam** (Punkt 160 ms), **Mittel** (100 ms) und **Schnell** (70 ms, Standard). Dazu einstellbar: Kästchengröße (Klein, Mittel, Groß) und Wiederholung (Endlos oder Einmal). Der Sender zeigt die geschätzte Dauer eines Durchlaufs.
- Textnachrichten bis 400 Zeichen tippt man direkt in der App. Kleine Dateien bis 1 KB kann man auswählen. Der Empfänger kann jederzeit einsteigen, braucht aber einen vollständigen Durchlauf.
- Funktioniert komplett ohne Netzwerk. Handy B zeigt an, ob der Kontrast reicht. Bei Problemen: Tempo „Langsam“ wählen, das Kästchen gut sichtbar halten und die Geräte ruhig halten.

So geht es:

1. Handy A: Senden → Morse → Text eingeben oder kleine Datei wählen → Tempo und Größe wählen → Morse starten.
2. Handy B: Empfangen → Morse → Kamera öffnen und Zugriff erlauben.
3. Kästchen gut sichtbar in die Bildmitte nehmen, etwa 10–20 cm Abstand. Der Empfänger findet es selbst.

### Auf dem PC nutzen (Windows)

Auf der Startseite gibt es die Auswahl **PC → Programm für Windows laden**. Dahinter liegen eine Anleitung und die Datei `lichtbruecke.exe`.

- Die Datei enthält das ganze Terminal-Programm und die nötige Laufzeit (Bun). Sie ist etwa 94 MB groß.
- Ein Doppelklick öffnet ein Menü im Terminal-Fenster: Datei als QR-Codes zeigen, Nachricht als QR-Code zeigen, Funkbrücke starten, Hilfe.
- Dateien kann man in das Fenster ziehen. Bei Licht erscheinen die QR-Codes direkt im Terminal, bei Funkbrücke die Adresse und ein QR-Code für das Handy.
- Enthalten sind **Licht** (QR-Codes, bis 4 MB) und **Funkbrücke** (große Dateien per lokalem WLAN). Turbo, Prisma, Ton und Morse gibt es in der Browser-App.
- Das Programm ist nicht signiert. Windows zeigt beim ersten Start vielleicht einen Schutz-Hinweis („Windows hat den PC geschützt“). Über „Weitere Informationen“ → „Trotzdem ausführen“ geht es weiter.
- Die Datei wird bei jedem Build aus `src/index.ts` erzeugt und liegt auf der Website unter `download/lichtbruecke.exe`. Sie wird nicht im Repository gespeichert.

### Funkbrücke

Für große Dateien. Der optische Code ist nur der Startschlüssel. Danach laufen die Daten direkt zwischen den Geräten.

**Zwei Handys:**

1. Beide Handys sind im gleichen WLAN oder Hotspot. Kein Internet nötig.
2. Handy A: Senden → Funkbrücke → Datei wählen → Verbindungscode zeigen.
3. Handy B: Empfangen → Funkbrücke → Verbindungscode scannen.
4. Handy B zeigt einen Antwortcode. Handy A scannt ihn.
5. Die Browser bauen eine direkte, verschlüsselte WebRTC-Verbindung auf. Die Datei läuft in großen Stücken (je nach Browser bis 256 KB) mit Prüfsumme und Bestätigung.

Es gibt keinen Server und kein Konto. Der Verbindungsaufbau nutzt nur lokale Netzwerkadressen. Wenn kein gemeinsames WLAN oder Hotspot verfügbar ist, fällt man auf Licht oder Turbo zurück.

**PC-Terminal → Handy und zurück:**

```sh
lichtbruecke funk <datei>
```

Das Terminal startet einen lokalen Server und zeigt einen QR-Code mit der Adresse. Die Handy-App scannt ihn im Modus Funkbrücke → Empfangen und öffnet die lokale Seite. Dort kann man die Datei herunterladen oder eine Datei an den PC senden. Dateien vom Handy landen im Ordner `received/`.

## PC-Terminal installieren und starten

Für Windows gibt es die fertige `lichtbruecke.exe` auf der Website unter **PC**. Wer das Terminal-Programm selbst bauen oder mit Bun starten will:

Voraussetzungen: [Bun](https://bun.sh) und ein modernes Terminal.

```sh
bun install
bun run start -- --help
```

Beispiele:

```sh
# Datei als ASCII-QR-Folge zeigen (automatischer Stil)
bun run start -- send foto.jpg

# Reines ASCII erzwingen
bun run start -- send foto.jpg --ascii --fps 6

# Blockmodus erzwingen (für kleinere Terminals)
bun run start -- send foto.jpg --blocks

# Kurze Nachricht senden
bun run start -- send --text "Hallo vom PC"

# Nur den ersten Rahmen ausgeben und beenden
bun run start -- send foto.jpg --once

# Lokale Funkbrücke für große Dateien
bun run start -- funk video.mp4

# Funkbrücke mit festem Port und Empfangsordner
bun run start -- funk video.mp4 --port 8787 --out received
```

Optionen für `send`:

- `--ascii` / `--blocks`: Darstellung im Terminal
- `--fps N`: 1–20 Bilder pro Sekunde (Standard 8)
- `--once`: nur den ersten Rahmen ausgeben
- `--text "..."`: Nachricht statt Datei senden

Optionen für `funk`:

- `--port N`: Port (Standard 8787)
- `--out DIR`: Zielordner für Uploads vom Handy (Standard `received`)
- `--host IP`: lokale Adresse, die im QR-Code erscheint
- `--no-qr`: keinen QR-Code im Terminal zeigen

Im Terminal beendet man den Sendemodus mit `Strg+C`.

## Handy-App installieren

1. https://rian2acc.github.io/lichtbruecke/ im Browser öffnen.
2. Einmal laden, damit der Service Worker alle Dateien speichert.
3. Optional zum Startbildschirm hinzufügen:
   - Android/Chrome: Menü → „App installieren“ oder „Zum Startbildschirm hinzufügen“.
   - iPhone/Safari: Teilen → „Zum Home-Bildschirm“.
4. Danach funktioniert die Seite offline. Die Kamera braucht HTTPS; GitHub Pages liefert HTTPS.

## Entwicklung

```sh
bun install
bun test          # 67 Tests: Protokoll, QR, Turbo, Prisma, Ton, Morse, Signal, Terminal, lokaler Server
bun run typecheck
bun run build     # Terminal-Bundle nach dist/, Web-App nach docs/ und PC-Programm nach docs/download/
bun run build:pc  # nur das Windows-Programm nach docs/download/lichtbruecke.exe
bun run dev:web   # Web-App bauen und auf http://0.0.0.0:3000 ausliefern
```

Die Web-App wird nach `docs/` gebaut. GitHub Actions (`.github/workflows/pages.yml`) baut sie bei jedem Push auf `main` und veröffentlicht sie über GitHub Pages. Schriften und Icons werden beim Build aus den npm-Paketen bzw. per Skript erzeugt; im Repository liegen nur Quelltext und Konfiguration.

Nach Änderungen an der Web-App lokal:

```sh
bun run build:web
```

Dabei die Cache-Version in `web/sw.js` erhöhen, damit installierte Geräte die neuen Dateien laden.

## Aufbau

```
src/core/        Gemeinsamer Kern
  crc32.ts       Prüfsummen
  base45.ts      Kompakte Textkodierung für QR-Alphanumeric
  protocol.ts    Rahmenformat, Metadaten, FrameCollector
  qr.ts          QR-Matrix erzeugen und Rahmen als QR-Text kodieren
  turbo.ts       Farbkacheln kodieren und aus Kamerabildern lesen
  prisma.ts      8-Farben-Raster mit 3 Bit pro Kachel und lokaler Farbkalibrierung
  sound.ts       Ton-Modem: 16-Tonen-FSK, Fehlerschutz, Sender und Empfänger
  morse.ts       Morse-Modem: Punkte, Striche, Rahmen und Kamera-Auswertung
  morse-roi.ts   Sucht das blinkende Kästchen im Kamerabild
src/cli/         PC-Terminal
  terminal.ts    ASCII- und Blockdarstellung, automatische Blockgröße
  server.ts      Lokale Funkbrücke für PC ↔ Handy
  menu.ts        Menü für den Doppelklick auf lichtbruecke.exe
  help.ts        Hilfe und Versionsnummer
src/index.ts     CLI-Einstieg
scripts/
  build-pc.ts    Baut docs/download/lichtbruecke.exe für Windows
web/             Handy-Web-App (PWA)
  app.ts         Abläufe und Ereignisse
  state.ts       Gemeinsamer Zustand und Hilfsfunktionen
  views.ts       HTML-Ansichten
  chrome.ts      Kopfzeile, Banner, Erklärbereich und Datei-Symbol
  pc-view.ts     PC-Seite mit Anleitung und Download
  morse-views.ts Morse-Ansichten
  morse-actions.ts Morse-Abläufe und Kamerasteuerung
  scanner.ts     Kamera, QR-Scanner (jsQR), Turbo-Decoder
  guide.ts       Animierter Turbo-Guide auf dem Empfänger
  webrtc.ts      Funkbrücke zwischen zwei Browsern
  tone.ts        Ton abspielen und Mikrofon auslesen
  morse.ts       Kästchen blinken lassen und Kamera auslesen
  render.ts      QR und Farbkacheln auf Canvas zeichnen
  sw.js          Offline-Cache
  manifest.json  PWA-Manifest
docs/            Build-Ergebnis für GitHub Pages (nicht im Repo)
.github/         GitHub-Actions-Workflow für Pages
tests/           Tests
scripts/         Build, lokaler Webserver, Icons
```

## Protokoll in Kurzform

- Jeder Rahmen beginnt mit `LB` und Version `1`.
- Danach folgen Typ, Transfer-ID, Sequenznummer, Gesamtzahl, Länge, Nutzdaten und CRC32.
- Für QR wird der Rahmen mit Base45 kodiert und mit `LB1:` davor als QR-Alphanumeric-Text gespeichert.
- Der erste Rahmen enthält kompakte Binär-Metadaten: Art, Name, Typ, Größe, CRC32 der ganzen Datei, Blockgröße und Anzahl der Datenrahmen.
- Der Empfänger sammelt Rahmen in beliebiger Reihenfolge. Wenn alle da sind, prüft er Größe und CRC32 und setzt die Datei zusammen.
- Turbo nutzt dasselbe Rahmenformat, packt die Bytes aber als 2-Bit-Farbkacheln in ein 92×92-Raster.
- Prisma nutzt dasselbe Rahmenformat, packt die Bytes aber als 3-Bit-Farbkacheln in ein 136×136-Raster. Vier Farbtafeln in den Ecken dienen der lokalen Kalibrierung von Helligkeit und Farbstich.
- Bei Licht, Turbo und Prisma wiederholt der Sender den Startrahmen alle 24 Datenrahmen. Bei Funkbrücke wählt der Sender die Stückgröße nach dem Limit des Browsers (bis 256 KB).
- Ton nutzt dasselbe Rahmenformat, packt jedes Paket aber in 16-Tonen-FSK-Symbole (8 Bit pro Takt) mit Faltungscode, Verwürfelung, doppeltem Kopf und CRC16. Die Stückgröße beträgt 1.024 Bytes, der Sender wiederholt alle Rahmen endlos.
- Morse überträgt keine Rahmen im Lichtbrücke-Format, sondern eigene Morse-Rahmen: Trainingsmuster, Startmarke `=`, zwölf Zeichen Kopf (Art, Länge, CRC32) und die Nutzdaten als Base32, wieder mit `=` abgeschlossen. Texte nutzen die Kurzform `T` + fünf Zeichen CRC32 + Text als Base32. Alles besteht aus gültigen Morsezeichen.
- Die Funkbrücke nutzt dasselbe Rahmenformat für den Verbindungscode (komprimiertes SDP mit deflate-raw) und danach einen WebRTC-DataChannel für die Datei.

## Grenzen und offene Punkte

- **Echte Kameras:** Die QR- und Turbo-Erkennung ist mit gerenderten Bildern, schräger Perspektive, kleinen Rahmen (etwa 3 Pixel pro Kachel), Unschärfe und einem aufgezeichneten WebM-Video getestet. Ein Test mit echten Handykameras vor einem echten Bildschirm steht aus. Helligkeit, Fokus, Bildschirmflimmern und Kamerawinkel beeinflussen die Erkennung. Die hohen Turbo-Raten (12–16 fps) sind auf echten Geräten noch nicht gemessen.
- **Prisma mit echten Kameras:** Prisma ist mit gerenderten Bildern getestet: schräge Perspektive, voller Rahmen, kleines Hochformat, Unschärfe, Rauschen, Dunkelheit sowie Helligkeitsverlauf mit Farbstich. Ein Test mit echten Handykameras vor einem echten Bildschirm steht aus. Das dichte Raster braucht einen großen, scharfen Code im Bild und eine ruhige Kamera. Die 70 KB/s sind auf echten Geräten noch nicht gemessen.
- **PC-Programm unter Windows:** Die Datei `lichtbruecke.exe` wird beim Build für Windows (64 Bit) erzeugt. In der Cloud-Umgebung ließ sie sich nicht auf einem echten Windows-PC starten. Das Menü, der Licht-Versand und die Funkbrücke sind mit Bun unter Linux getestet. Auf Windows bitte beim ersten Start prüfen: Doppelklick, Menü, QR-Darstellung im Fenster und die Funkbrücke im WLAN.
- **Funkbrücke zwischen zwei Handys:** Der WebRTC-Aufbau mit rein lokalen Adressen konnte in der Cloud-Umgebung nicht getestet werden, weil dort kein gemeinsames lokales Netzwerk verfügbar ist. Auf echten Geräten im gleichen WLAN oder Hotspot testen. Wenn die Verbindung scheitert, Licht oder Turbo nutzen.
- **Hotspots:** Manche Hotspots erlauben keine direkte Kommunikation zwischen Geräten. Dann ein normales WLAN verwenden oder Licht/Turbo.
- **Sehr große Dateien:** Die Funkbrücke streamt in Stücken und nutzt im Browser verfügbaren Speicher (OPFS), wo möglich. Die praktische Größe hängt vom Handy, Browser und freien Speicher ab. Downloads großer Dateien können auf dem iPhone über das Teilen-Menü gespeichert werden.
- **Ton mit echten Geräten:** Der Ton-Modus ist mit simulierten Kanälen getestet: sauberer Klang, Lautsprecher-Frequenzgang, Echo bis etwa 20 ms, Rauschen bis unter 0 dB, Übersteuerung, Taktversatz, Einstieg mitten im Paket und Abtastraten-Umrechnung (44,1 kHz). Ein Test mit echten Lautsprechern und Mikrofonen (zwei Handys nebeneinander) steht aus. Lautstärke, Abstand, Raumhall und die Mikrofonverarbeitung der Geräte beeinflussen die Übertragung. Der Ton-Modus ist bewusst deutlich langsamer als früher (ca. 27 B/s schnell, ca. 18 B/s sicher) und auf kurze Texte und kleine Dateien bis 32 KB begrenzt. Wenn wenig ankommt: Tempo „Sicher“ wählen und die Geräte näher zusammenhalten.
- **Ton-Rückkanal:** Nicht eingebaut. Der Sender wiederholt die Rahmen einfach. Das kostet etwas Tempo, ist aber robuster und braucht auf dem Sender keine Mikrofonrechte.
- **Morse mit echten Geräten:** Beim ersten Test mit zwei echten Handys kam keine Nachricht an. Der Empfänger wurde danach umgebaut: Er sucht das blinkende Kästchen selbst im Bild, hält die gefundene Fläche fest und bricht bei verlorenem Kontakt von allein ab. Zusätzlich sind Texte jetzt in einer Kurzform ohne Dateinamen und Typ unterwegs; „Hi“ dauert bei „Schnell“ etwa 16 statt 77 Sekunden. Die Auswertung ist mit simulierten Kamerabildern getestet: kleine und außermittige Kästchen, Bildrate 15 bis 30 Bilder pro Sekunde, Unschärfe, Rauschen, schwacher Kontrast, Lichtschwankungen, Einstieg mitten im Rahmen und falsche Prüfsummen. Ein erneuter Test mit zwei echten Handys steht aus. Tempo „Schnell“ ist jetzt Standard und braucht eine helle, ruhige Kamera mit flüssigem Bild; bei Schwierigkeiten „Mittel“ oder „Langsam“ nehmen. Morse bleibt baulich langsam: Lange Texte dauern mehrere Minuten.
- **Zeitlupen-Video:** Der Video-Weg für Turbo ist mit einem WebM-Video in Chromium getestet. Echte Zeitlupen-Dateien von iPhone und Android sollten auf den Geräten geprüft werden.
- **Reines ASCII:** Braucht ein hohes Terminal. Für kleine Terminals gibt es den Blockmodus.

## Lizenz

MIT
