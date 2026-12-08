# FotoEdit

PWA für iPhone, iPad und Mac: Fotos und Videos von der SD-Karte wählen und als **umbenannte Kopien**
(Schema `JJMMTT-Anlass-Nummer.Endung`, z. B. `251121-Oman-501.jpg`) über „In Dateien sichern“ auf eine SSD legen.
Die Dateien auf der Karte bleiben unverändert. Alles läuft lokal im Browser, nichts wird hochgeladen.

- Aufnahmedatum aus JPEG, HEIC, DNG/RAW (TIFF-basiert, RW2, RAF), MOV/MP4; sonst Dateidatum (markiert).
- RAW+JPEG und Live Photos (gleicher Name, andere Endung) erhalten dieselbe Nummer.
- Datum: Reisebeginn (für alle gleich) oder Aufnahmetag jedes Fotos.
- iPhone-Fotos: Die Kopie erhält eine neue Apple-`PhotoIdentifier` (sonst übernimmt Fotos am Mac beim Import
  den alten Namen `IMG_…` des Originals aus der Mediathek). Sonst bleibt jedes Byte gleich.
- Merkt sich pro Anlass den Reisebeginn und die nächste freie Nummer.
- Sichern direkt in einen gewählten Ordner (Chrome/Edge, z. B. am Mac; überschreibt nie), in Paketen über das
  Teilen-Menü (iPhone/iPad), oder als ZIP (ohne Kompression, max. 4 GB). Safari am Mac kann keinen Ordner wählen.

Version: `APP_VERSION` in `app.js` und `VERSION` in `sw.js` immer gemeinsam erhöhen.

Tests: `npm test` (Namensregeln). Datumsleser zusätzlich mit eigenen Beispieldateien:
`FOTOEDIT_FIXTURES=<ordner> npm test`, daneben `expected.json` aus
`exiftool -j -api QuickTimeUTC=1 -d "%Y-%m-%d %H:%M:%S" -FileName -DateTimeOriginal -QuickTime:CreationDate -QuickTime:CreateDate <ordner>`.
