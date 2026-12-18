# About this fork

This fork is a Linux fokused veriation that should improve the usage with Wayland.  
As a bonus it adds Meikiocr for a great option for local OCR in context of games.  
It was created with the assist of Claude.   

---------------------------------------------------------------------------------------
# YomiNinja

YomiNinja is an application for extracting text from any type of visual content and is designed with language learners in mind.

## Demonstration with [10ten](https://github.com/birchill/10ten-ja-reader)

https://github.com/matt-m-o/YomiNinja/assets/25914763/2bb02444-fc41-44e7-bc9e-c66d0d40d7b3

## Demonstration with [Yomichan](https://github.com/FooSoft/yomichan)

https://github.com/matt-m-o/YomiNinja/assets/25914763/1868db47-5b50-44c1-a5b3-694d46c69e28

The extracted text overlays the original content, allowing for quick look-ups with pop-up dictionaries like [10ten](https://github.com/birchill/10ten-ja-reader), [Yomitan](https://github.com/themoeway/yomitan) and [Inkah](https://chromewebstore.google.com/detail/inkah-chinese-korean-pop/pcgmedbmchghfgikplcimdmfldfnecec). <br>
It minimizes distractions and simplifies the process of looking up unfamiliar words. <br>
This is especially beneficial for language learners who study through videos or games.

YomiNinja is perfect for:

- Language learners who study through games, videos, or any other visual content.
- Anyone who values a distraction-free, efficient way to look up unfamiliar words.
- Users looking for seamless text extraction and workflow improvement.

Check out this [video](https://www.youtube.com/watch?v=sF1isrgjwZI) by [ganqqwerty](https://github.com/ganqqwerty) to get started quickly and easily!

## Dictionary Extensions
YomiNinja supports web browser dictionary extensions, enabling convenient word lookup without external applications. <br>
While not all extensions are currently installable, [10Ten](https://github.com/birchill/10ten-ja-reader) and [Yomitan](https://github.com/themoeway/yomitan) have been successfully tested and are included as pre-installed options for simplified installation. <br>


## Installation
### Windows
You need Windows 10 or 11 and [VCRedist](https://www.techpowerup.com/download/visual-c-redistributable-runtime-package-all-in-one/) installed. <br>
If you are using the N or KN edition of Windows 10 or 11, please be aware that you will also need to install the [Media Feature Pack](https://support.microsoft.com/en-us/topic/media-feature-pack-list-for-windows-n-editions-c1c6fffa-d052-8338-7a79-a4bb980a700a). This is necessary to ensure that all the required DLLs are installed.

[Download](https://github.com/matt-m-o/YomiNinja/releases) and install the latest YomiNinja release. <br>

### Linux
YomiNinja supports both X11 and Wayland sessions.
1. Install [xdotool](https://github.com/jordansissel/xdotool?tab=readme-ov-file#installation).
2. Download the YomiNinja package corresponding to your distribution.
3. Install the package. For example, on Debian-based distributions:

    ```commandline
    sudo dpkg -i yomininja-e_x.x.x_amd64.deb
    ```

#### Wayland
Wayland doesn't let applications grab keys or read the screen by themselves, so YomiNinja uses the [XDG desktop portals](https://flatpak.github.io/xdg-desktop-portal/) and your compositor's tools instead.

- **Hotkeys** are registered through the GlobalShortcuts portal (KDE Plasma 5.27+, GNOME 48+, Hyprland). The first time, and whenever you change a hotkey, your desktop asks you to confirm it. You can change the key combinations later in your desktop's shortcut settings.
- **Screenshots** of the monitor you are working on are taken with `spectacle` (KDE Plasma) or [`grim`](https://sr.ht/~emersion/grim/) (Hyprland, Sway, niri and other wlroots compositors). Other desktops (e.g. GNOME) use the Screenshot portal, which may ask for permission. Install the tool for your desktop if it's missing.
- **Capture sources** selected in YomiNinja (a specific window or screen) use the screen share dialog once, then frames are taken from that stream without further prompts.
- YomiNinja runs through XWayland by default, so the overlay can be positioned on any monitor and kept on top. When running as a native Wayland client (`--ozone-platform=wayland`), the overlay is positioned and kept on top through the compositor on KDE Plasma, Hyprland and Sway; on other desktops the compositor decides where it goes.
- **Mouse button hotkeys and "OCR on Print Screen"**: Wayland only sends mouse buttons to the focused window, so YomiNinja reads them from the input devices directly. Allow it in Settings → Hotkeys (asks for the administrator password). This installs `/etc/udev/rules.d/70-yomininja-input.rules`, which gives the logged-in user access to mice, and optionally keyboards for Print Screen. Keyboard access lets programs you run read keystrokes, so only enable it if you need Print Screen. Use "Revoke access" or delete the file to undo it. Without it, these hotkeys only work while YomiNinja is focused. On Print Screen, a screenshot copied to the clipboard by your desktop is used if one appears; otherwise YomiNinja captures the active monitor itself.

If your desktop doesn't provide the GlobalShortcuts portal (e.g. Sway), bind these commands to keys in your compositor's configuration. They are sent to the running YomiNinja instance:

| Command | Action |
| --- | --- |
| `yomininja --ocr` | OCR with the selected engine |
| `yomininja --ocr=google-lens` | OCR with a specific engine (`google-lens`, `cloud-vision`, `paddleocr`, `mangaocr`, `meikiocr`) |
| `yomininja --toggle-overlay` | Toggle the OCR results |
| `yomininja --show-overlay` / `--hide-overlay` | Show / hide the OCR results |
| `yomininja --copy-text` | Copy the hovered text |
| `yomininja --toggle-movable-overlay` | Toggle manual overlay adjustment |

For example, in Sway: `bindsym Mod1+s exec yomininja --ocr`. Replace `yomininja` with the path of the installed executable or AppImage. The remote control API (Settings → Hotkeys) can be used the same way with `curl`.

Troubleshooting: these environment variables turn individual Wayland integrations off: `YOMININJA_DISABLE_SHORTCUTS_PORTAL=1` (use Electron's shortcuts instead of the portal), `YOMININJA_DISABLE_EVDEV=1` (don't read input devices), `YOMININJA_DISABLE_KWIN_POINTER=1` (don't follow the cursor through KWin).
### macOS
[Download](https://github.com/matt-m-o/YomiNinja/releases) and install the latest YomiNinja release. <br>

Notes:
- The ARM64 version for macOS might show the message "YomiNinja is damaged and can't be opened". You can work around this issue by running the command ```xattr -cr /Applications/YomiNinja.app```
- The list of available languages for the Apple Vision OCR engine depends on your macOS version.



## Current features

- Text extraction from the entire screen or specific window.
- Built-in pop-up dictionaries.
- Chrome Extensions (partial support).
- OCR Templates (predefined text areas, optimizing OCR efficiency).
- Auto OCR.
- Text to speech.
- WebSocket for Texthookers.


## Planned Features

- Text extraction from snip.
- Anki integration.
- History.
- Text translation.
- Support for more OCR engines.
- Support for more TTS voices.


## Supported Languages

- English
- Japanese
- Chinese
- Korean

## Supported OCR Engines

- [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)
- [Google Cloud Vision](https://cloud.google.com/vision/docs)
- [Google Lens](https://lens.google/intl/pt-BR/#translate)
- [Manga OCR](https://github.com/kha-white/manga-ocr)
- [meikiocr](https://github.com/rtr46/meikiocr)
- [Apple's Vision Framework](https://developer.apple.com/documentation/vision)

## Building
1. Clone the git repository
    ```commandline
    git clone https://github.com/matt-m-o/YomiNinja.git && cd YomiNinja
    ```

2. Build OCR services:
    ```commandline
    cd ./ocr_services/py_ocr_service
    ./gen_grpc_service.bat
    ./build.bat
    cd ../..
    ./copy_py_ocr_service_build.bat
    ```
   
3. Based on your platform, download and extract the latest build of [PPOCR-Inference-Service](https://github.com/matt-m-o/PPOCR-Inference-Service/releases) into the appropriate directory:

    - Windows: `./bin/win32/ppocr`
    - Linux: `./bin/linux/ppocr`

4. (optional) Download [10ten](https://github.com/birchill/10ten-ja-reader/releases) for Electron, and place the zip file into the following directory:
       
       ./yomininja-e/extensions/

5. Install node modules. Note: `--force` is used due to outdated react-furi peerDependencies, but it should function normally.
    ```commandline
    cd yomininja-e && npm install --force
    ```
6. Generate gRPC Protobuf types
    ```commandline
    npm run grpc-types
    ```
7. Build
    ```commandline
    npm run dist
    ```


## Inspired by:
- [Yomichan](https://github.com/FooSoft/yomichan)
- [mokuro](https://github.com/kha-white/mokuro)
- [kanjitomo-ocr](https://github.com/sakarika/kanjitomo-ocr)


