# Security

## Reporting a problem

Please don't open a public issue. Use **Report a vulnerability** on this repository's Security tab: only the maintainers can
see it. Tell us your SolversScope version, your system and how to make it happen. We are a student robotics team, so give
us a few days to answer.

Fixes go into the newest version only. SolversScope tells you when there is one.

## What we do

- **Packages:** nothing that ships in the app may have a known moderate or worse vulnerability. `npm run check:security`
  checks it, every Windows check runs it, and an installer can't be built if it fails. GitHub also alerts us. Tools that only
  build the app or its documentation may have known ones until their makers fix them: they never reach your computer.
- **Updates** are signed. The app refuses one that isn't ours.
- **Windows** only show SolversScope's own files, without access to Node, the camera, the microphone or your location. Links
  open in your browser, and only if they are web pages.
- **Downloads** use https, and programs are checked against a known hash before they run.
- **The Ask tab's model** runs in a sealed process: no internet, no files, no other programs.
- **Multiplayer and the leaderboard** treat what other players send as untrusted. The database can't be read or written
  directly.

## Good to know

- Logs and the Drive Sim's robot code are yours: the Drive Sim runs the code of the project you choose, like Android Studio
  does. Only open projects you trust.
- Live data from a robot comes over the robot's own network without encryption, because robots don't support it.
