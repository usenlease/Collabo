# CloudCollabo iOS

Native iOS client and ReplayKit broadcast extension are a separate target from the existing web deployment.

## Integration contract
- Authenticate using the existing CloudCollabo identity and invited meeting API. Never embed server API secrets.
- Obtain a participant token only for the authenticated invited member during the scheduled meeting.
- Use the supported RealtimeKit native SDK and its documented ReplayKit broadcast integration. Do not send raw frames to the attendance API.
- Use RPSystemBroadcastPickerView to request user-approved screen broadcasting. Keep microphone, camera, stop sharing and leave controls in the meeting app.
- Attendance starts on successful room connection, not broadcast start, and stops on disconnect or scheduled end.
- Test screen sharing across Safari, Chrome and other apps on physical iPad and iPhone, including stop, reconnect, audio and expired meeting.

## Release gates
Create an Xcode application and Broadcast Upload Extension, configure matching App Group and provisioning profiles as required by the SDK, integrate the supported SDK, build on macOS, test on physical devices, then distribute via TestFlight. This directory is not yet a runnable application. Browser screen capture cannot be enabled by a server-side setting.
