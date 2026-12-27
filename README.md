# Bibliothek Fernbedienung

Das Handy als einfache Fernbedienung für die Bibliothek am PC, ähnlich wie ein Stream Deck.

- **Uhr:** dunkler Ruhebildschirm mit Uhrzeit und Datum. Antippen öffnet das Menü.
- **Menü:** drei große Knöpfe für Musik, Playlists und Spiele.
- **Musik:** Cover, Titel, Zurück, Pause und Weiter.
- **Playlists:** zeigt alle Playlists. Antippen öffnet die Songs, ein Tipp auf einen Song startet ihn, „Mischen“ spielt alles gemischt.
- **Spiele:** zweimal tippen startet das Spiel am PC.
- Nach einer Minute ohne Berührung kommt die Uhr zurück.

Die App läuft im Browser des Handys, auf iPhone und Android. Handy und PC müssen im selben WLAN sein.

## Einrichten

1. Bibliothek am PC schließen.
2. In die installierte App einbauen (braucht Node.js, legt vorher ein Backup an):
   ```
   node pc/einbauen.js "<Ordner der App>\resources\app"
   ```
3. Bibliothek öffnen und links auf **Handy** klicken, dann **Einschalten**. Fragt Windows nach dem Netzwerk, „Zulassen“ für private Netzwerke wählen.
4. QR-Code mit der Handykamera scannen.
5. Im Browser des Handys „Zum Startbildschirm“ wählen, dann liegt die Fernbedienung wie eine App auf dem Handy.

Für ein Update die Schritte 1 und 2 wiederholen.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `handy/` | die Handy-App (HTML, CSS, JavaScript) |
| `pc/lib/fernbedienung/` | kleiner Server in der PC-App, Port 47812 |
| `pc/public/` | Knopf „Handy“ und Kopplung in der PC-App |
| `pc/einbauen.js` | Einbau in die installierte App |
| `test/test.js` | Test gegen die echte PC-App (Playwright, ffmpeg) |

## Sicherheit

- Ausgeschaltet, bis man sie in der PC-App einschaltet.
- Nur aus dem Heimnetz und nur für gekoppelte Handys. Der Code gilt fünf Minuten, für ein Handy und höchstens fünf Versuche.
- Das Handy kann nur Musik steuern, Playlists abspielen und Spiele aus der Bibliothek starten. Auf Dateien und Einstellungen hat es keinen Zugriff.
- Die Verbindung ist nicht verschlüsselt (HTTP), also nur im eigenen WLAN benutzen und den Port nicht im Router freigeben.

## Fremder Code

[NoSleep.js](https://github.com/richtr/NoSleep.js) (MIT) hält das Display an, [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) erzeugt den QR-Code.
