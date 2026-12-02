# bRadioX.com

**Licence: [Open BSV License version 4](LICENSE)**, © The Bitcoin Corporation Ltd. (GitHub labels it "Other" because it is not on GitHub's standard licence list.)

The website for **bRadioX**, bradiox.com: Radio you can join.. Part of the bWalletX family, by The Bitcoin Corporation Ltd (company no. 16735102).

Live at https://bradiox.com. Deploys from `main` on Vercel.

## Stations

The Stations section carries the Scam City Radio stations (radio.scammerscartel.com), in step with the game. The feed is read in `stations-feed.js` only (vercel.json passes `/api/radio/stations` to Scam City's feed); `stations.js` draws the cards and plays. No feed: the section stays hidden. To see it with test data, open the page with `?fixture=1` (`fixtures/radio-stations.fixture.json`; also used on localhost when the feed is missing).
