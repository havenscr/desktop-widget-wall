# Privacy

Ridgeline is a desktop app that runs on your own Windows PC. The project runs no server and
has no accounts of its own. This page says what the app does with data from a Google account
when you sign in to YouTube in Tools.

## What the app asks for

To read: `https://www.googleapis.com/auth/youtube.readonly` (view your YouTube
account). With it the app can read. It cannot change, post or delete anything on the account.

To reply in a live chat, and only if you want that: a second, separate sign-in for each channel
(up to three, under YouTube posting in Tools). It asks for
`https://www.googleapis.com/auth/youtube.force-ssl`, the permission that allows posting. Google
describes it as managing your YouTube account, which is more than the app does with it. The app
sends the reply you typed, after you press send and a wait of 5 seconds in which you can cancel.
It also looks up that channel's name and its live broadcasts. It never edits or deletes anything.

You sign in with an OAuth client that you make in your own Google Cloud project. The project
ships no client of its own and receives nothing from yours.

## What it reads

- Your playlists and the videos in them.
- Your liked videos.
- The results of a music search that you type.
- The title, the channel's name and the length of a video you add to a playlist you made on the wall, and of the videos in such a playlist that still lack them when you open it to edit. Only the video's id is sent with your YouTube sign-in.
- The title, the channel's name and the length of videos the wall itself played in the last 30 days (the For you tab's "Back to" shelf). The wall keeps only each video's id and the time it started, at most 200, in one small file on this PC; signing out of YouTube deletes it (or empties it if Windows will not let it be deleted). A video played in the YouTube Music app or a browser is never recorded.

For each video the app reads the title, the channel's name, the length, the view and like counts, the upload date,
the first part of the description (shown only in the hover card of a search result; held in memory, never written to disk), and the flags that say
whether the video can play in an embedded player. It does not read the comments under videos.

On Air also reads, for the one channel you name there: whether it is live or has a broadcast
scheduled, the number of viewers, and the live chat (each message, with its author's name and
picture).

## What it does with it

The app shows these lists on the wall and plays the video you pick. It uses the data for
nothing else.

## Where it is kept

- **The lists** stay in the app's memory. They are gone when you sign out or close the app.
- **The live chat** stays in the app's memory and is never written to disk. The id and name of the
  channel you named on On Air are kept in `onair-channel.json` in the app's config folder.
- **A posting sign-in** is kept in Windows Credential Manager, with the channel's id, name and handle.
- **An item you add to the wall's own watch list** is kept in the app's local storage on this
  PC until you remove it: its kind, its id and the name shown for it (the video's title unless
  you rename it). That list is built from links you paste. Nothing is copied into it from your
  YouTube library on its own. A playlist you make on the wall is one more item in that list (its
  kind, a code made on the wall and its name). Its videos are kept in a second local storage
  key: for each video its id and, once the player has reported them or YouTube has answered
  for them while you are signed in, its channel and length; its title, the same way or as the
  name you gave a saved video that you add (a name you gave is never replaced); and the
  playlist's shuffle and repeat switches. Nothing is created on YouTube.
- **The sign-in** (Google's refresh token) is kept in Windows Credential Manager. Your client
  id and client secret are kept there too when you enter them in the app. If you supply them
  as a `youtube.json` file in the app's config folder instead, they stay in that file, which
  you made and the app only reads. The short-lived access token stays in memory only.
- **The log** `wall2-youtube.log` holds fixed words, an HTTP status and a duration. It never
  holds an id, a token, a title, a channel or the words of a search.

## Who it is shared with

No one. Data that the app receives from Google is not sent to the project, to its developer
or to any third party. The app talks to Google only: the sign-in, YouTube's Data API, and
YouTube's own picture host and player for the small pictures and for playback.

## Taking the access away

- In the app: Tools, YouTube, Sign out. The app tells Google to end the grant and deletes the
  stored sign-in. If you are offline, the stored sign-in is still deleted, and you can end the
  grant at Google as below.
- Posting: each channel's row under YouTube posting in Tools has its own Sign out. It deletes that
  stored sign-in. When posting and reading share one client id, Google may count them as one grant, so
  signing out of either can leave the grant open at Google. To end it for certain, remove the app at Google.
- At Google: remove the app at <https://myaccount.google.com/permissions>.
- Uninstalling the app does not sign out for you. Sign out first, or remove the app at Google.

## Google's terms

The app uses YouTube API Services. By using the YouTube part of the app you agree to the
[YouTube Terms of Service](https://www.youtube.com/t/terms). Google's own handling of your
data is described in the [Google Privacy Policy](https://policies.google.com/privacy).

## Wispr Flow dictations (Shelf)

If Wispr Flow is installed, the Shelf's Dictations list reads its history from the local file `%APPDATA%\Wispr Flow\flow.sqlite`.

- **Read:** only the text of the newest dictations (the cleaned text, any edit you made, the raw words before Flow's AI pass), the time, the app and the word count. The file is opened read only and the wall never changes Flow's history; while reading, SQLite may create its shared-memory file (`flow.sqlite-shm`) beside it, as any reader does.
- **Never read:** the audio recordings and the screenshots Flow keeps, and any other column.
- **Kept and sent:** nothing. The text is held in memory while the Shelf shows it and is never written to disk, logged or sent anywhere. Copy puts one text on the clipboard when you press a button.
- If Flow keeps no history (its own privacy setting), the card says so.

## Share link (Shelf captures)

- **Sent:** only when you right-click a capture, choose "Share link" and confirm the second step. The file itself and its name (the name only, no folder, with unusual characters replaced) go to your share service, with the share key as a bearer token. Anyone with the link it returns can see the file. Nothing is sent before the confirm, and nothing about the other captures is sent.
- **Where it goes:** the address in `feeds.json` (`shareBaseUrl`). With none set, Share link is hidden and a new key cannot be saved. An install that saved a key before the setting existed keeps using its earlier address until the setting is added; a key saved with the setting set is tied to it (`share-key.json` in the config folder) and stops working if the setting is removed.
- **Kept:** the share key, in Windows Credential Manager on this PC. You type it once in Tools. The page never receives it back; it learns only whether one is set. Forget in Tools removes it. The link is put on the clipboard and shown nowhere else, except in the Shelf's result chip when the clipboard copy fails after the upload, so you can copy it by hand.
- **Logged:** nothing. The key, the file's path, its name and the link are never written to a log or to an error message. To delete a shared file, use your share service's own tools; the wall does not delete shared files.
