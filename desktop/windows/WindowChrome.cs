using System.Runtime.InteropServices;

namespace Svara;

// One window bar, as on macOS: the page header fills the top of the window and the window
// buttons sit at its right end. The window keeps its Windows frame styles, so resize borders,
// Snap, the system menu and the DWM shadow stay available. Only the caption area is removed.
internal sealed partial class TrialWindow
{
    private const int WmNcCalcSize = 0x0083;
    private const int WmNcHitTest = 0x0084;
    private const int WmNcLButtonDown = 0x00A1;
    private const int HtTransparent = -1;
    private const int HtClient = 1;
    private const int HtCaption = 2;
    private const int HtTop = 12;
    private const int SmCxSizeFrame = 32;
    private const int SmCySizeFrame = 33;
    private const int SmCxPaddedBorder = 92;
    private const int SmSwapButton = 23;
    private const int VkLButton = 0x01;
    private const int VkRButton = 0x02;
    private const int SwRestore = 9;
    private const uint SwpFrameChanged = 0x0020, SwpNoMove = 0x0002, SwpNoSize = 0x0001, SwpNoZOrder = 0x0004, SwpNoActivate = 0x0010;
    private const int DwmUseImmersiveDarkMode = 20;
    private const int DwmWindowCornerPreference = 33;
    private const int DwmCornerRound = 2;

    // The page header is 40 px in the Linear shell and 44 px in the Srāva shell, as on macOS.
    private int headerHeight = 40;

    // The script adds the native-win class, the window buttons and the drag areas to every app page,
    // which includes the pilot license page. The shared CSS keeps the header clear of the buttons.
    private const string ChromeScript = """
        (() => {
          if (window.top !== window || !window.chrome?.webview) return;
          const mark = () => document.documentElement.classList.add("native-win");
          if (document.documentElement) mark();
          else new MutationObserver((_, watch) => {
            if (!document.documentElement) return;
            watch.disconnect();
            mark();
          }).observe(document, { childList: true });
          const glyphs = { minimize: "", maximize: "", restore: "", close: "" };
          const post = (action) => window.chrome.webview.postMessage({ type: "window", action });
          const css = `
        :root.native-win { --srava-window-bar: 32px; }
        :root.native-win:has(#root > .shell > .top) { --srava-window-bar: 44px; }
        :root.native-win[data-ui-shell="linear"]:has(#root > .shell > .top) { --srava-window-bar: 40px; }
        #srava-window-controls { position: fixed; top: 0; right: 0; z-index: 2147483647; display: flex;
          height: var(--srava-window-bar); color: inherit; app-region: no-drag; -webkit-app-region: no-drag; }
        #srava-window-controls > button { all: unset; box-sizing: border-box; display: grid; place-items: center;
          width: 46px; height: 100%; color: inherit; cursor: default; transition: background-color 83ms linear;
          font: 10px/1 "Segoe Fluent Icons", "Segoe MDL2 Assets"; }
        #srava-window-controls > button:hover { background: color-mix(in srgb, currentColor 9%, transparent); }
        #srava-window-controls > button:active { background: color-mix(in srgb, currentColor 6%, transparent); }
        #srava-window-controls > [data-window="close"]:hover { background: #c42b1c; color: #fff; }
        #srava-window-controls > [data-window="close"]:active { background: color-mix(in srgb, #c42b1c 90%, transparent); color: #fff; }
        :root.window-inactive #srava-window-controls > button:not(:hover) { opacity: 0.45; }
        #srava-window-drag { position: fixed; top: 0; left: 0; right: 138px; height: 32px; z-index: 2147483646;
          pointer-events: none; app-region: drag; -webkit-app-region: drag; }
        :root:has(#root > .shell > .top) #srava-window-drag { display: none; }
        #srava-window-edge { position: fixed; top: 0; left: 0; right: 138px; height: 5px; z-index: 2147483646;
          cursor: ns-resize; app-region: no-drag; -webkit-app-region: no-drag; }
        :root.window-maximized #srava-window-edge { display: none; }
        @media (forced-colors: active) {
          #srava-window-controls > button:hover { background: Highlight; color: HighlightText; }
        }`;
          let bar;
          const state = { maximized: false, active: true };
          const show = () => {
            const root = document.documentElement;
            root.classList.toggle("window-maximized", state.maximized);
            root.classList.toggle("window-inactive", !state.active);
            const button = bar?.querySelector('[data-window="maximize"]');
            if (!button) return;
            const label = state.maximized ? "Restore" : "Maximize";
            button.textContent = state.maximized ? glyphs.restore : glyphs.maximize;
            button.title = label;
            button.setAttribute("aria-label", label);
          };
          window.sravaWindowState = (next) => {
            state.maximized = Boolean(next?.maximized);
            state.active = next?.active !== false;
            show();
          };
          const build = () => {
            if (!document.body || document.getElementById("srava-window-controls")) return;
            const style = document.createElement("style");
            style.textContent = css;
            (document.head || document.documentElement).append(style);
            // Pages without a header get a drag area. It comes first, so later no-drag areas cut it.
            const drag = document.createElement("div");
            drag.id = "srava-window-drag";
            // The top border of a window without a caption is inside the page.
            const edge = document.createElement("div");
            edge.id = "srava-window-edge";
            edge.addEventListener("mousedown", (event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              post("resize");
            });
            bar = document.createElement("div");
            bar.id = "srava-window-controls";
            bar.setAttribute("role", "group");
            bar.setAttribute("aria-label", "Window");
            for (const [action, label] of [["minimize", "Minimize"], ["maximize", "Maximize"], ["close", "Close"]]) {
              const button = document.createElement("button");
              button.type = "button";
              button.tabIndex = -1;
              button.dataset.window = action;
              button.title = label;
              button.setAttribute("aria-label", label);
              button.textContent = glyphs[action];
              // Keep the keyboard focus in the page, as the Windows caption buttons do.
              button.addEventListener("mousedown", (event) => event.preventDefault());
              button.addEventListener("click", () => post(action));
              bar.append(button);
            }
            document.body.prepend(drag);
            document.body.append(edge, bar);
            show();
          };
          if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build, { once: true });
          else build();
        })();
        """;

    // The caption is not part of the window size, so ClientSize gives the same page size as on macOS.
    protected override Size SizeFromClientSize(Size clientSize)
    {
        var border = ResizeBorder(DeviceDpi);
        return new Size(clientSize.Width + 2 * border.Width, clientSize.Height + border.Height);
    }

    private static Size ResizeBorder(int dpi)
    {
        var padded = GetSystemMetricsForDpi(SmCxPaddedBorder, (uint)dpi);
        return new Size(GetSystemMetricsForDpi(SmCxSizeFrame, (uint)dpi) + padded,
            GetSystemMetricsForDpi(SmCySizeFrame, (uint)dpi) + padded);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WmNcCalcSize && m.WParam != IntPtr.Zero)
        {
            // Let Windows size the left, right and bottom borders, then give the caption to the page.
            // A maximized window extends past the screen by its border, so keep that part out of view.
            var top = Marshal.ReadInt32(m.LParam, 4);
            base.WndProc(ref m);
            Marshal.WriteInt32(m.LParam, 4, top + (IsZoomed(Handle) ? ResizeBorder(DeviceDpi).Height : 0));
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
        // Before the page shows, the top of the startup screen moves the window, as a caption does.
        if (m.Msg == WmNcHitTest && (int)m.Result == HtClient && !view.Visible)
        {
            var point = PointToClient(new Point(unchecked((short)(long)m.LParam), unchecked((short)((long)m.LParam >> 16))));
            if (WindowState == FormWindowState.Normal && point.Y < ResizeBorder(DeviceDpi).Height / 2) m.Result = HtTop;
            else if (point.Y < LogicalToDeviceUnits(headerHeight)) m.Result = HtCaption;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        var corner = DwmCornerRound;
        _ = DwmSetWindowAttribute(Handle, DwmWindowCornerPreference, ref corner, sizeof(int));
        ApplyTitleBar();
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, SwpFrameChanged | SwpNoMove | SwpNoSize | SwpNoZOrder | SwpNoActivate);
    }

    // DWMWA_USE_IMMERSIVE_DARK_MODE sets the border and system menu to the page polarity.
    // Older Windows 10 builds ignore it and keep the light frame.
    private void ApplyTitleBar()
    {
        if (!IsHandleCreated) return;
        var dark = light ? 0 : 1;
        _ = DwmSetWindowAttribute(Handle, DwmUseImmersiveDarkMode, ref dark, sizeof(int));
    }

    private void WindowCommand(string action)
    {
        switch (action)
        {
            case "minimize":
                WindowState = FormWindowState.Minimized;
                break;
            case "maximize":
                WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
                break;
            case "close":
                Close();
                break;
            case "resize":
                // The page has the mouse. Give the press to Windows as a press on the top border.
                var button = GetSystemMetrics(SmSwapButton) != 0 ? VkRButton : VkLButton;
                if (WindowState != FormWindowState.Normal || (GetAsyncKeyState(button) & 0x8000) == 0) return;
                var cursor = Cursor.Position;
                ReleaseCapture();
                _ = SendMessage(Handle, WmNcLButtonDown, HtTop, (cursor.Y << 16) | (cursor.X & 0xFFFF));
                break;
        }
    }

    private FormWindowState shownState = FormWindowState.Normal;

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState == shownState) return;
        shownState = WindowState;
        SendWindowState();
    }

    private bool windowActive = true;

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        windowActive = true;
        SendWindowState();
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        windowActive = false;
        SendWindowState();
    }

    private void SendWindowState()
    {
        if (closing.IsCancellationRequested || view.CoreWebView2 is not { } core) return;
        var maximized = WindowState == FormWindowState.Maximized ? "true" : "false";
        var active = windowActive ? "true" : "false";
        _ = core.ExecuteScriptAsync($"window.sravaWindowState?.({{ maximized: {maximized}, active: {active} }})");
    }

    // Shows the window in front when a second copy of the app starts or the browser returns to the app.
    internal void ComeToFront()
    {
        if (closing.IsCancellationRequested) return;
        if (WindowState == FormWindowState.Minimized) ShowWindow(Handle, SwRestore);
        SetForegroundWindow(Handle);
        Activate();
    }

    // The startup text lets the window take the mouse, so the window moves before the page shows.
    private sealed class StartupLabel : Label
    {
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WmNcHitTest)
            {
                m.Result = HtTransparent;
                return;
            }
            base.WndProc(ref m);
        }
    }

    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(int processId);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);

    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);

    private static IntPtr SendMessage(IntPtr window, int message, int wParam, int lParam) =>
        SendMessage(window, message, (IntPtr)wParam, (IntPtr)lParam);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetricsForDpi(int index, uint dpi);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
}
