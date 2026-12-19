NIDS (Network Intrusion Detection System) for Windows 10 and 11 (64-bit)

INSTALL
1. Extract the whole ZIP (right-click it > Extract All).
2. Double-click "Install NIDS".
   Windows may say "Windows protected your PC" because the installer is not signed by a registered company.
   If you trust where you got it, choose "More info" > "Run anyway".
3. If asked, install Npcap from the page that opens. It is the free driver that reads network traffic.
4. NIDS opens in your browser. Create your account and press Run.

Later, open it with the "NIDS" icon on your desktop.

YOUR DATA
Your network history and settings stay on this computer.
Your username, email and a protected form of your password are stored online (with Supabase), so the same account
works on every PC. Signing in needs an internet connection.
NIDS reads connection details (addresses, ports, sizes, times) and the names of sites this PC looks up.
It does not read files, the screen, passwords, messages or page contents.
Only use it on computers and networks you own or are allowed to monitor.

STOP OR REMOVE
Folder: %LOCALAPPDATA%\Programs\NIDS
"stop-live" closes it. "Uninstall NIDS" removes it with its history and settings.
Your online account is not deleted by that; ask the publisher to delete it.

If it does not start, the reason is in backend\logs in that folder.
