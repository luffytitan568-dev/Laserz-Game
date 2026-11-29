'use strict';
/*
 * LASERZ settings for whoever hosts this copy of the game.
 *
 * googleClientId: turns on "Sign in with Google".
 *   1. Go to https://console.cloud.google.com/apis/credentials
 *   2. Create credentials -> OAuth client ID -> Application type "Web application"
 *   3. Under "Authorized JavaScript origins" add every address the game is served from,
 *      e.g. http://localhost:8000 and https://<you>.github.io
 *   4. Paste the client ID (it ends in .apps.googleusercontent.com) below.
 *   Leave it empty and players can still sign in as guests.
 *
 * peer: the matchmaking server used to connect players for online play.
 *   null uses the free public PeerJS server. To run your own (npm i peer && npx peerjs --port 9000),
 *   set e.g. { host: 'your.server', port: 443, path: '/', secure: true }.
 *   For a quick test you can also add ?peer=localhost:9000/ to the game's URL.
 */
window.LASERZ_CONFIG = {
  googleClientId: '940137407356-m8tltg36qt62mfp83ch1tn6sgjsj38br.apps.googleusercontent.com',
  peer: null,
};
