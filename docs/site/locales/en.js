export default {
  "meta": {
    "description": "Cybercafe Developer Assistant: start local services, sync proxy rules, and view logs in one window while using your staging URLs.",
    "title": "Cybercafe Developer Assistant"
  },
  "nav": {
    "skip": "Skip to content",
    "label": "Main navigation",
    "guide": "Guide",
    "download": "Download"
  },
  "hero": {
    "eyebrow": "CYBERCAFE DEVELOPER ASSISTANT",
    "titleLead": "Local development,",
    "titleEnd": "with familiar staging URLs.",
    "description": "Start services, sync proxy rules, and view logs.",
    "descriptionEnd": "Use the desktop app or browser panel. Your choice.",
    "choose": "Choose your setup",
    "guide": "See how it works",
    "platforms": "macOS and Windows · Desktop / Web",
    "imageAlt": "Cybercafe panel with a project list on the left and project actions, proxy status, and a Node version menu on the right",
    "imageCaption": "Projects, proxy settings, and runtimes in one place."
  },
  "features": {
    "label": "Features",
    "startTitle": "Open it. Get started.",
    "startBody": "The desktop app starts or reuses Whistle and installs it if needed. Choose a workspace to start your projects.",
    "routingTitle": "Keep your staging URLs.",
    "routingBody": "Access local code through your staging URLs. The page badge helps you check where the page came from.",
    "logsTitle": "Logs, inside the panel.",
    "logsBody": "Read live output, stop services, and restart them without extra terminal windows."
  },
  "download": {
    "eyebrow": "GET STARTED",
    "title": "Choose how you develop.",
    "description": "Download an installer from the latest release.",
    "macos": "View macOS installers",
    "macosHint": "Open the DMG and drag the app to Applications.",
    "windows": "View Windows installers",
    "windowsHint": "Run the installer and follow the instructions.",
    "nodePrefix": "First install ",
    "nodeLink": "Node.js 20+ (including npm)",
    "nodeSuffix": ". The desktop app installs Whistle if missing. For the Web version, follow the setup steps.",
    "releases": "All releases and release notes",
    "install": "Download for {platform} ↓",
    "assetLabel": "Download {name}",
    "latest": "Latest release {version} · Installers hosted on GitHub Releases"
  },
  "web": {
    "eyebrow": "PREFER A BROWSER?",
    "title": "Web version",
    "description": "Run Whistle locally and use the panel in your browser. No desktop app required.",
    "source": "View Web source",
    "steps": "Setup steps",
    "installNode": "Install Node.js 20+ (including npm), ",
    "downloadSource": "download the Web source",
    "extract": ", and extract it.",
    "command": "Open a terminal in the tool directory and run:",
    "open": "Open ",
    "panel": "the local project panel",
    "configure": ", choose a workspace in Health Check, configure your browser proxy and certificate, then start a project. If Whistle is already running, run ",
    "loadPlugin": " to load the plugin.",
    "shutdown": "Closing the tab leaves services running. When finished, stop projects in the panel, then run ",
    "branchPrefix": ". The Web interface and features follow the ",
    "branchSuffix": " branch."
  },
  "guide": {
    "eyebrow": "DESKTOP GUIDE",
    "title": "Three steps to start.",
    "full": "Read the full guide (Chinese)",
    "installTitle": "Install and open",
    "installBody": "Install Node.js and the desktop app. The app prepares Whistle automatically without a separate terminal.",
    "workspaceTitle": "Choose your workspace",
    "workspaceBody": "Choose the project directory. Cybercafe detects the workspace and lists its subprojects. Your selection and recent workspaces are saved.",
    "startTitle": "Start a project and open its page",
    "startBody": "Use Health Check to configure dependencies, certificates, and proxy settings. Start a project, open its staging page, and check the local-page badge."
  },
  "screenshots": {
    "title": "Screenshots: Node versions, Health Check, and proxy settings",
    "nodeAlt": "Node version manager showing project requirements, installed versions, and removal controls",
    "nodeCaption": "Node versions: check project requirements and manage locally installed versions.",
    "checkAlt": "Health Check dialog with Advanced browser proxy setup instructions",
    "checkCaption": "Health Check and Advanced: inspect the environment and review browser proxy and VPN routing instructions."
  },
  "faq": {
    "title": "Frequently asked questions",
    "badgeQuestion": "What do the page badges mean?",
    "proxyQuestion": "Do I need to configure a browser proxy?",
    "proxyBody": "Choose a connection mode in Health Check. Browser proxy settings are under Health Check → Advanced; the ⓘ explains ZeroOmega installation and routing. Route only the staging domain on port 18443 to 127.0.0.1:8899 and keep your existing settings for other traffic. After quitting the app, switch the extension back to the system proxy.",
    "macosQuestion": "What if macOS says Apple cannot verify the app?",
    "macosBody": "The current package is not notarized by Apple. After checking that it came from this project, open System Settings → Privacy & Security and choose Open Anyway next to the blocked-app notice. See ",
    "appleLink": "Apple’s instructions",
    "quitQuestion": "Does quitting stop the services?",
    "quitBody": "The desktop app stops project services and terminal tasks it started, restores proxy settings it changed, and stops Whistle if it started and still manages that instance. Closing the Web tab leaves services running: stop projects in the panel, then run w2 stop.",
    "accessQuestion": "Why do downloads or the full guide require sign-in?",
    "accessBody": "If the repository is private, you need a GitHub account with access to read the guide and download releases. A public website does not change repository or download permissions."
  },
  "badge": {
    "staging": "Staging deployment",
    "stagingBody": ": the page is marked as a staging deployment, or the local proxy switch is off",
    "local": "Local · store · :15173",
    "localBody": ": the current page response matches a local service instance and has been confirmed. The details show local routing; the project name and port vary",
    "pending": "Rules ready · Page not confirmed",
    "pendingBody": ": a local service is ready, but this page has not been confirmed as coming from it. Check the proxy and sync status, then refresh",
    "expired": "Status expired · :15173",
    "expiredBody": ": the local instance status is over 30 seconds old or has an invalid timestamp. Check sync and Whistle in Health Check",
    "unavailable": "Sync unavailable",
    "unavailableBody": ": no valid sync status is available, or it has expired without a corresponding local instance. Check Whistle and the plugin",
    "scope": "A badge describes this page, not every tab. It is absent if the page bypasses Whistle or browser policy blocks the script. The staging entry currently has no isolated remote mode, so later requests can still match local rules. To compare with staging, turn off the local proxy switch and refresh; this also affects other proxied tabs. ",
    "guide": "Read the full badge guide (Chinese)"
  },
  "footer": {
    "tagline": "Make debugging simpler.",
    "github": "View the project on GitHub ↗"
  },
  "language": {
    "label": "Choose language"
  }
};
