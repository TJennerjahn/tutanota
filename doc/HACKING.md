# Hacking on the Tuta Mail client

![Overview](Overview.svg)

## Basic structure

* [`src/`](../src): Common part and the desktop client code
* [`app-android/`](../app-android): Android specific parts
* [`app-ios/`](../app-ios): iOS specific parts
* [`libs/`](../libs): "vendor" directory containing our dependencies in non-minified and minified form. May be improved.
  We take security seriously so we review diff between each version.
* [`resources/`](../resources): some resources (mostly images) which are used in the project. Most of the are embedded
  to the code.
* [`test/`](../test): test code
* [`android.js`](../android.js): script for building Android app
* [`make.js`](../make.js): script for building dev version
* [`desktop.js`](../desktop.js): script for building the release version of the desktop clients
* [`webapp.js`](../webapp.js): script for building release versions of the web application
* [`fdroid-metadata-workaround`](../fdroid-metadata-workaround): is a link inside app-android so that F-Droid can find
  our metadata because our Android project is not in the root. Can be removed once it's fixed in F-Droid.
* [`tutao-pub.pem`](../tutao-pub.pem): public key which is used to verify desktop clients

## Code structure

Web part of the app is split in three parts: client, worker and common. All code in the `src/` except for the `api/`
directory is intended for GUI and system interaction. Code in the `api`
contains most of the logic for server communication, encryption, indexing etc.

### Glossary

* `SomethingView`: Big part of the app, corresponds to the URL, e.g. `mail`, `contact`, `settings`, `search`
* `SomethingListView`: Component which displays things in the list, usually in the second column
* `SomethingViewer`: Component which usually displays one element (e.g. selected email or contact)
* `SomethingModel`: Logic for some part of the app, lives in the main part
* `SomethingController`: Something that does some bookkeeping or general action but is not tied to the specific part
* `SomethingFacade`: Logic for one domain, lives in the api part
* `SomethingApp`: Something that communicates with native part to execute tasks in certain domain
* `app`: Part of the bigger domain structure. Currently there's `system` app for accounts and such and
  `tutanota` app for mails and contacts
* `Entity`: Object corresponding to the server database entity
* `TypeModel`: Describes entity type
* `TypeRef`: Small object which lets us know which entity it is and find `TypeModel` if needed

### Communication

Worker, main thread & apps communicate through the messages. Protocol is described in the
[RemoteMessageDispatcher](../src/app-kit/native-bridge/shared/MessageDispatcher.ts).
See [WorkerClient](../src/applications/common/api/main/WorkerClient.ts)
and
[WorkerImpl](../src/applications/common/api/worker/WorkerImpl.ts) for the client and server part.

Native code communicates through the [NativeInterface](../src/app-kit/native-bridge/common/NativeInterface.ts).

### UI code

UI code uses [Mithril](http://mithril.js.org/). It is a tiny framework which does routing & implement virtual DOM. It
uses a "hyperscript" language (`m(ComponentOrDomElement, {param: value}, [children]`). It may seem intimidating at first
but it's actually quite simple.

#### Defining a new Mithril component

Our preferred way of making Mithril components is through the ES6 classes. Before we've been creating instances of these
classes manually but that's not how Mithril should be used. Preferred way is to pass class and attributes
("props" if you come from React) to hyperscript and let it do its thing. Because of that we sometimes have two versions
of the components, newer one has "N" suffix like `ButtonN`. It is almost always preferable to use new-style components.

Current preferred way looks roughly like that:

```typescript
// Defining
import { Component } from "mithril"

type Attrs = { param1: string, paramTwo?: number }

class MyComponent implements Component<Attrs> {
	view(vnode: Vnode<Attrs>) {
		return m(".h1", "Hello " + vnode.attrs.param1)
	}
}

// Usage

// ...
m(MyComponent, { param1: "Mithril", param2: 1 })
```

### Network

For working with entities it is preferable to use injected `EntityWorker` whenever possible and not using freestanding
functions. It makes easier to substitute network interfaces when needed.

One level below `EntityWorker` lays `EntityRestInterface` which is either `EntityRestClient` or `EntityRestCache`
currently. Caches saves requested entities is the memory and updates them with WebSocket events.

If you're listening for WebSocket updates in the worker part (and you should justify doing that) then you should change
[EventBus](../src/applications/common/api/worker/EventBusClient.ts) to do that. For the main thread you can subscribe to the
[EventController](../src/applications/common/api/main/EventController.ts).

`EventBus` and `EntityRestClient` make sure that entities are automatically encrypted/decrypted when needed. See
[decryptAndMapToInstance()](../src/platform-kit/base/base-crypto/CryptoFacade.ts).

#### Entity updates

Most of the server database changes are reflected in the `EntityUpdate`s we receive from server. They describe operation
which happened to the entity. Updates are grouped into `EntityEventBatch`es. These batches are ordered and client tries
tp stay up-to-date with the server (for caching and indexing).

## Workflow and Testing

See [HACKING](./HACKING.md) for build pre-requisites.

Prepare the project:

1. Clone the repository: `git clone https://github.com/tutao/tutanota.git`
2. Switch into the repository directory: `cd tutanota`
3. Initialize liboqs and argon2 submodules: `git submodule init`
4. Synchronize submodules: `git submodule sync --recursive`
5. Update submodules: `git submodule update`
6. Run `npm ci` to install dependencies.

To build the web client without specific target (will use browser URL as an API endpoint).

```bash
node make
```

You can run `node make prod` to run it against the production server.

Start any web server serving `build` directory, and you should be good to go. e.g.

```bash
npx serve build -s -p 9000` or `python -m SimpleHTTPServer 9000
```

To build desktop client against the production server:

```bash
node make -d prod
```

## Android app

Prerequisites:

You need to have Android SDK and NDK (28.2.13676358). The simplest way it to use Android studio but anything that can
run Gradle will do.

To build Android app against production server you first need to build webapp (like `node make prod`) and then build
the Android app like you would normally (e.g. import the project under `android-app` in Android Studio, run the `app`
target for the mail app).

For building calendar app run `node make prod -a calendar instead.

## iOS app

Prerequisites:

You need XCode, xcodegen.
You might need swiftlint swift-format.
You can install them through homebrew.

To build iOS app, build the web part (`node make prod`). Then generate iOS projects:

```bash
pushd tuta-sdk/ios # go into SDK directory
xcodegen # generate XCode project
popd # go back

mkdir -p build
mkdir -p build-calendar-app

cd app-ios # go into iOS app directory, generate projects for both apps
xcodegen --spec calendar-project.yml
xcodegen --spec mail-project.yml
```

After that you can open `app-ios/tuta.xcworkspace` in XCode and build the mail app.

For building calendar app run `node make prod -a calenar` instead.

### Running the mail app on an iOS simulator against production

The web build selects the server. Use `node make prod` to bundle the production
endpoint (`https://app.tuta.com`), and the `tuta prod` scheme with the
`Debug Production` configuration for a debuggable native app.

In addition to Xcode and XcodeGen, install the Node version in `.nvmrc`, Rust,
and Emscripten 3.1.59 (see [BUILDING.md](./BUILDING.md)). Initialize dependencies
with `npm ci`; its postinstall step also checks out the pinned Git submodules.
The Rust targets needed on an Apple Silicon Mac are:

```bash
rustup target add wasm32-unknown-unknown aarch64-apple-ios-sim x86_64-apple-darwin
```

The Intel macOS target is also needed because the web development build compiles
both macOS architectures of the mimimi Node module.

Make sure `emcc` is on `PATH` (source your `emsdk_env.sh`), then build from the
repository root. If using nvm, run `nvm use` after sourcing the Emscripten
environment so its bundled Node does not override the repository's version:

```bash
node make prod
mkdir -p build-calendar-app build-drive-app
npm run ios:generate-project
xcrun simctl list devices available
```

Set `TUTA_SIMULATOR_UDID` to an available iPhone simulator from that list:

```bash
export TUTA_SIMULATOR_UDID='<simulator UUID>'
xcodebuild -workspace app-ios/tuta.xcworkspace \
  -scheme 'tuta prod' -configuration 'Debug Production' \
  -destination "platform=iOS Simulator,id=$TUTA_SIMULATOR_UDID" \
  -derivedDataPath DerivedData -jobs 3 -skipMacroValidation \
  CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= CODE_SIGNING_ALLOWED=YES build
xcrun simctl boot "$TUTA_SIMULATOR_UDID" # omit if already booted
xcrun simctl bootstatus "$TUTA_SIMULATOR_UDID" -b
xcrun simctl install "$TUTA_SIMULATOR_UDID" \
  'DerivedData/Build/Products/Debug Production-iphonesimulator/Tuta Mail.app'
bash app-ios/buildScripts/smoke-mail-simulator.sh "$TUTA_SIMULATOR_UDID"
```

`-skipMacroValidation` allows the project's pinned Mockable macro to run in a
command-line build. Alternatively, approve that macro in Xcode first and omit
the flag. Ad hoc signing preserves the simulator app's entitlements without
requiring Tuta's Apple signing team. A
physical-device build requires separate signing and provisioning, including the
app and extension entitlements.

View the simulator in Xcode's Device Hub on Xcode 27, or Simulator on earlier
Xcode versions. After TypeScript changes, repeat `node make prod` before the
native build so the bundled resources are refreshed. Serialize iOS builds:
the Rust SDK and tokenizer build scripts share generated output paths.

The smoke check catches immediate startup exits, including the iOS 27 failure
when an app has not adopted the scene lifecycle. It leaves the app running and
writes stdout/stderr to `artifacts/ios-development/`. Also inspect the login
screen and open the signup plan selector to verify production API access
without creating an account. Check returning from the Home screen and both a
cold and warm `tutanota://signup` deep link when changing lifecycle code.

### Running a personal fork on a physical iPhone

Use a unique personal bundle ID and your own Apple development team so the
fork can coexist with the official app and keep separate credentials/storage.
After the production web build and normal project generation above, run:

```bash
python3 app-ios/buildScripts/generate-personal-mail-project.py \
  --team '<your ten-character team ID>' \
  --bundle-id '<your unique reverse-DNS bundle ID>'
rustup target add aarch64-apple-ios
xcrun devicectl list devices
export TUTA_IPHONE_UDID='<connected iPhone UDID>'
export TUTA_DEVELOPMENT_TEAM='<your ten-character team ID>'
export TUTA_BUNDLE_ID='<the same personal bundle ID>'
CARGO_BUILD_JOBS=2 xcodebuild \
  -workspace native-cache/ios-personal/TutaPersonal.xcworkspace \
  -scheme 'tuta prod' -configuration 'Debug Production' \
  -destination "platform=iOS,id=$TUTA_IPHONE_UDID" \
  -derivedDataPath DerivedData -jobs 3 -skipMacroValidation \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  DEVELOPMENT_TEAM="$TUTA_DEVELOPMENT_TEAM" \
  CODE_SIGN_IDENTITY='Apple Development' CODE_SIGN_STYLE=Automatic build
codesign --verify --deep --strict \
  'DerivedData/Build/Products/Debug Production-iphoneos/Tuta Fork.app'
xcrun devicectl device install app --device "$TUTA_IPHONE_UDID" \
  'DerivedData/Build/Products/Debug Production-iphoneos/Tuta Fork.app'
xcrun devicectl device process launch --device "$TUTA_IPHONE_UDID" "$TUTA_BUNDLE_ID"
```

The phone must be paired, unlocked, and have Developer Mode enabled. Xcode must
be signed in to a developer account that supports App Groups. The generator
creates `TutaPersonal.xcodeproj` and a workspace under `native-cache/ios-personal/`;
these generated files are ignored by Git. Use only `Debug Production` for this
personal project. Re-run the generator after changing the main project spec.
The app is named **Tuta Fork**; the original projects and signing files remain
available for standard builds.

The personal app and its extensions share only the fork's App Group and
keychain namespace. This build omits the restricted default-mail-client
entitlement, iCloud entitlements, and access to the official Calendar/Drive
App Groups. Production login uses the bundled production web configuration;
push delivery and App Store purchases need separate qualification for the
personal bundle ID. Confirm the visible login screen and a stable process
after installation; a successful build or installation alone is insufficient.

In Device Hub, leave **Device > Keyboard > Simulate Hardware Keyboard** disabled
when testing the iPhone's on-screen keyboard. The preview can obscure secure
password input; verify that keyboard directly on the phone.

### Native iPhone tab bar experiment

The mail shell uses a system `UITabBarController` on iPhones running iOS 26 or
newer. Emails, Contacts, Calendar (and Drive when enabled) use native tabs;
contextual Search uses the trailing system Search tab. The existing single web
app still owns screen content, routes, account feature flags, and search scope.
Older iOS versions, iPads, Android, and browsers retain the web navigation bar.

`NativeTabBarController.swift` keeps the web controller permanently full-screen
beneath a transparent UIKit tab controller. UIKit accepts and animates a tab tap
immediately; its delegate then sends a tab identifier to the web router. Web
acknowledgements do not reselect the same tab or reparent the web controller.
`BottomNav.ts` sends localized tabs, selection, and visibility through
`NativeTabBar.ts`. The coordinator coalesces the old route's removal and the new
route's mount across the render boundary, avoiding a hide/show flash.
The web marker takes no layout space: columns and scroll viewports extend behind
the glass. A trailing spacer inside each outer scroll region uses the measured
native bar inset so the last control can scroll above it. Never pad the column
itself: that clips Calendar and Settings at the bar's top edge. The fixed calendar
month page also allows vertical scrolling by this inset. Removing the
marker for mail details or multiselect hides the native bar and preserves the web action toolbar.
Dialogs, web drawers, and the keyboard also hide native controls so they cannot
overlap the active web UI. The native sidebar moves the tabs with the whole main
view; tapping the exposed main view dismisses it. Native scroll-to-minimize is
disabled because scrolling is owned by the web panels.

After changes, rebuild the production web assets and signed iPhone app using the
commands above. Run `npm test -- -f NativeTabBar` with Emscripten on `PATH`.
On the phone, verify switching between each available tab, Search from Contacts
and Calendar, a mail detail and its action toolbar, multiselect, a drawer/dialog,
and returning to the app from the Home screen. Also switch tabs repeatedly and
rapidly: the selection indicator must move directly to the tapped tab without
reversing or disappearing. Check the background behind the bar and the last
scrollable row's accessibility. Signup and StoreKit provisioning
for a personal bundle ID remain outside this experiment.

`NativeTabBarLayoutTest` exercises the real column layout and styles in a browser,
including Settings, calendar grids, month pages, lists, and nested scrollers.
Run it with `npm test -- --no-run -b --browser-cmd open -f NativeTabBarLayout`.
These geometry checks deliberately do not run in jsdom.

### Native iPhone sidebar experiment

On the same iOS 26+ iPhone shell, `NativeSidebarController` places a live UIKit
sidebar behind the existing web controller. Its drawer motion follows Increader:
a 304-point maximum width, a 56-point activation edge, a receded sidebar that
scales from 97.5% to full size, and a translated foreground with rounded corners,
shadow, and a subtle veil. Gestures use velocity projection and can interrupt the
spring at its visible position. Reduce Motion settles immediately.

`NativeSidebar.ts` projects explicit presentation values from the existing
sidebar components: localized labels, icons, selection, counts, expansion,
calendar visibility, and actions. UIKit renders those rows and the account rail.
The original application remains authoritative for data, permissions, routing,
and mutations. Native actions carry presentation-specific opaque identifiers;
callbacks from a previous route or account are rejected. The drawer closes before
opening existing web dialogs, dropdowns, or Settings. Those destination screens
retain their current implementation. There is one authenticated web session.

The Xcode prebuild step generates UIKit template images from the original web
SVG icons. Generated assets are ignored. Re-run the personal project generator
after adding Swift files or changing `mail-project.yml`.

Run `npm test -- -f NativeSidebar` and `npm test -- -f NativeTabBar`, then rebuild
the web assets and signed app. On the phone check button and edge-swipe opening,
tap and swipe dismissal, interrupted drags, folder selection, Contacts and
Calendar menus, web dialogs and their keyboards, Settings and return navigation,
and background/resume. The tab bar must move with the foreground while the native
drawer opens, retain its selection, and hide for web dialogs. Check populated nested folders and
shared calendars when an account with those states is available.

### Tests

To run sdk and node mimimi test:

```bash
cargo test --all
# Some sdk & node mimimi test requires actual local http server running, as we do not have "mock" server yet
# If on dev-machine, to run test including tests that requires local http server running:
cargo test --all --features test-with-local-http-server
```

To run all TypeScript tests:

```bash
npm test
```

To run only specific tests:

```bash
npm run test -- -f 'CalendarModel'
```

To run only specific tests without npm:

```bash
node test -f CalendarModel
```

To run tests in browser:

```bash
npm run test -- -br
```

To run tests only in browser:

```bash
npm run test -- --no-run -br
```

To show all test options:

```bash
npm:run test -- --help
```

## Chunking rules

- Don't import things statically which you don't want to be bundled together (e.g. importing settings from login will
  load whole settings at startup)
- `common-min` is api/common which is used by main and worker threads and is needed on startup (marked by `@bundleInto`)
  . rest of api/common is just `common`.
- `main` is the rest of the main thread code that is not gui related and does not depend on sanitizer/luxon
- `date` is luxon and everything that depends on it statically
- rest is obvious: `login`, `mail-view`, `mail-editor`, `calendar-view`, `search`, `settings`, `worker`
- anything can depend on `common-min`
- anything can depend on `common` except for `common-min` and `app.js`
- anything can depend on `app.js` except worker, common-min, common
- gui-related things (like `login` or `mail-view`) can depend on `gui-base`. Currently main also depends on `gui-base`
  but it's not good
- don't depend on `settings`/`subscription`/`login`/`mail-view`/`mail-editor`/`calendar-view`/`contacts` things
  statically
- anything that depends on luxon goes into `date` and is being imported dynamically
- native code is only imported from common code dynamically. Worker is exception for technical reasons.
- `contacts` and `mail-editor` depend on sanitizer statically, rest of the app doesn't

You can check if your imports respect chunking by running `node webapp local`.
