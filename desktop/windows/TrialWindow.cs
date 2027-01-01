using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Svara;

internal sealed partial class TrialWindow : Form
{
    private static readonly Size LicenseSize = new(500, 405);
    // These requests open the browser or File Explorer from a service process. Windows lets that
    // window come to the front only if the foreground app allows it, as Finder and Safari do on macOS.
    private static readonly HashSet<string> ForegroundRequests = new(StringComparer.Ordinal)
    {
        "/reveal", "/account/google", "/account/google/reopen", "/account/google/link", "/account/open",
        "/account/billing/checkout", "/account/billing/retry", "/account/billing/receipt",
    };
    private static readonly HashSet<string> TextCommands = new(StringComparer.Ordinal) { "cut", "copy", "paste", "selectAll" };
    private readonly DesktopService service = new();
    private readonly CancellationTokenSource closing = new();
    private readonly WebView2 view = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly Label startup = new StartupLabel
    {
        Dock = DockStyle.Fill,
        TextAlign = ContentAlignment.MiddleCenter,
        ForeColor = Color.White,
        Text = "Opening Srāva…",
    };
    private bool showingLicense = DesktopService.Pilot;
    private bool light;
    private bool pickerOpen;
    private bool billingReturnPending;
    private bool loaded;

    internal void BillingReturn()
    {
        billingReturnPending = true;
        ComeToFront();
        DeliverBillingReturn();
    }

    private void DeliverBillingReturn()
    {
        if (!billingReturnPending || !loaded || closing.IsCancellationRequested) return;
        billingReturnPending = false;
        _ = view.CoreWebView2.ExecuteScriptAsync("window.sravaBillingReturn = true; window.dispatchEvent(new Event('srava:billing-return'))");
    }

    internal TrialWindow()
    {
        Text = DesktopService.ProductName;
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(16, 16, 24);
        if (DesktopService.Pilot)
        {
            ClientSize = LicenseSize;
            MinimumSize = new Size(355, 340);
        }
        else
        {
            // The same first size and minimum as the macOS app. Later launches restore the last frame.
            var workArea = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1440, 900);
            MinimumSize = new Size(Math.Min(940, workArea.Width), Math.Min(620, workArea.Height));
            ClientSize = new Size(workArea.Width - 36, workArea.Height - 64);
            RestoreFrame();
        }
        var icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        if (icon != null) Icon = icon;
        Controls.Add(startup);
        Controls.Add(view);
        service.Stopped += details =>
        {
            if (closing.IsCancellationRequested || !IsHandleCreated) return;
            try { BeginInvoke(() => Fail("The local library service stopped. Srāva will close." + details)); }
            catch (InvalidOperationException) { }
        };
    }

    // The same error as the macOS app, then the window closes.
    private void Fail(string reason)
    {
        if (closing.IsCancellationRequested) return;
        MessageBox.Show(this, reason, DesktopService.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            await EnsureRuntimeAsync();
            // The macOS app plays audio without a click first. Do the same in WebView2.
            var options = new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required" };
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(DesktopService.Home, "WebView2"), options);
            if (closing.IsCancellationRequested) return;
            await view.EnsureCoreWebView2Async(environment);
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            // The menu stays on for text fields only. ContextMenuRequested removes the other commands.
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsPinchZoomEnabled = false;
            core.Settings.IsSwipeNavigationEnabled = false;
            // The header uses app-region: drag, as the macOS window bar does.
            core.Settings.IsNonClientRegionSupportEnabled = true;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(ChromeScript);
            core.NavigationStarting += (_, args) =>
            {
                if (IsAppPage(args.Uri)) return;
                args.Cancel = true;
                if (args.IsUserInitiated) OpenCatalog(args.Uri);
            };
            // Frames are blocked by the page CSP today. Keep them on the app origin even if that changes.
            core.FrameNavigationStarting += (_, args) =>
            {
                if (!IsAppPage(args.Uri)) args.Cancel = true;
            };
            core.NewWindowRequested += (_, args) =>
            {
                args.Handled = true;
                if (args.IsUserInitiated) OpenCatalog(args.Uri);
            };
            core.ContextMenuRequested += TextMenu;
            core.ProcessFailed += RendererFailed;
            core.WebMessageReceived += PageMessage;
            core.DOMContentLoaded += (_, _) => SendWindowState();
            core.NavigationCompleted += PageLoaded;
            core.DownloadStarting += SaveDownload;
            core.AddWebResourceRequestedFilter("https://svara.invalid/*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.Document);
            core.WebResourceRequested += ServeRequest;
            await service.StartAsync(closing.Token);
            core.Navigate(DesktopService.Origin.AbsoluteUri);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            if (closing.IsCancellationRequested) return;
            MessageBox.Show(this, error.Message, "Srāva could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
        catch (OperationCanceledException) when (closing.IsCancellationRequested) { }
    }

    // Text fields keep Cut, Copy, Paste and Select All, as the macOS Edit menu does. Other parts of the page get no menu.
    private static void TextMenu(object? sender, CoreWebView2ContextMenuRequestedEventArgs args)
    {
        if (!args.ContextMenuTarget.IsEditable)
        {
            args.Handled = true;
            return;
        }
        var items = args.MenuItems;
        for (var index = items.Count - 1; index >= 0; index--)
        {
            if (!TextCommands.Contains(items[index].Name)) items.RemoveAt(index);
        }
        if (items.Count == 0) args.Handled = true;
    }

    private readonly Queue<DateTime> reloads = new();

    // A crashed or hung page renderer leaves a blank window. Reload it, but stop after
    // repeated failures so a page that always crashes does not loop.
    private void RendererFailed(object? sender, CoreWebView2ProcessFailedEventArgs args)
    {
        if (closing.IsCancellationRequested) return;
        if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
        {
            Fail("The Windows display runtime stopped. Open Srāva again.");
            return;
        }
        if (args.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.RenderProcessExited
            or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)) return;
        var now = DateTime.UtcNow;
        while (reloads.Count > 0 && now - reloads.Peek() > TimeSpan.FromMinutes(1)) reloads.Dequeue();
        if (reloads.Count >= 3)
        {
            Fail("The display service stopped. Open Srāva again.");
            return;
        }
        reloads.Enqueue(now);
        view.CoreWebView2?.Reload();
    }

    private async Task EnsureRuntimeAsync()
    {
        try
        {
            if (!string.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString())) return;
        }
        catch (WebView2RuntimeNotFoundException) { }

        var setup = Path.Combine(AppContext.BaseDirectory, "MicrosoftEdgeWebview2Setup.exe");
        if (!File.Exists(setup))
            throw new InvalidOperationException("Install the Microsoft Edge WebView2 Runtime and open Srāva again.");
        startup.Text = "Installing the Windows display runtime…";
        var info = new ProcessStartInfo(setup)
        {
            Arguments = "/silent /install",
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        using var installer = Process.Start(info) ?? throw new InvalidOperationException("The Windows display runtime could not start.");
        await installer.WaitForExitAsync(closing.Token);
        if (installer.ExitCode != 0)
            throw new InvalidOperationException("The Windows display runtime could not be installed. Check your internet connection and open Srāva again.");
    }

    private static bool IsAppPage(string target) => Uri.TryCreate(target, UriKind.Absolute, out var uri) &&
        uri.Scheme == DesktopService.Origin.Scheme && uri.Authority == DesktopService.Origin.Authority;

    private static void OpenCatalog(string target)
    {
        if (!Uri.TryCreate(target, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort)
            return;
        if (uri.Host == "www.beatport.com" || (uri.Host == "www.chosic.com" && uri.AbsolutePath == "/music-genre-finder"))
        {
            try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception) { }
        }
    }

    private async void PageLoaded(object? sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (closing.IsCancellationRequested) return;
        if (!args.IsSuccess)
        {
            if (args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                startup.Text = "Srāva could not load. Close the window and try again.";
            return;
        }
        loaded = true;
        DeliverBillingReturn();
        view.Visible = true;
        view.BringToFront();
        SendWindowState();
        bool locked;
        try
        {
            locked = await view.CoreWebView2.ExecuteScriptAsync("Boolean(document.querySelector('[data-license-screen]'))") == "true";
        }
        catch (Exception) when (closing.IsCancellationRequested) { return; }
        if (closing.IsCancellationRequested || locked == showingLicense) return;
        showingLicense = locked;
        var workArea = Screen.FromControl(this).WorkingArea;
        MinimumSize = locked ? new Size(355, 340) : new Size(Math.Min(940, workArea.Width), Math.Min(620, workArea.Height));
        // The same sizes as the first window above and the macOS app.
        ClientSize = locked ? LicenseSize : new Size(workArea.Width - 36, workArea.Height - 64);
        CenterToScreen();
    }

    private string[] Pick(string mode)
    {
        if (mode is "folder" or "music-folder")
        {
            // Import accepts more than one folder, as on macOS. The music folder setting takes one.
            var several = mode == "folder";
            using var dialog = new FolderBrowserDialog
            {
                Description = several ? "Select one or more music folders" : "Select a music folder",
                UseDescriptionForTitle = true,
                Multiselect = several,
            };
            return dialog.ShowDialog(this) == DialogResult.OK ? dialog.SelectedPaths : [];
        }
        var xml = mode == "rekordbox-xml";
        var backup = mode == "library-backup";
        using var files = new OpenFileDialog
        {
            Title = xml ? "Select a Rekordbox XML file" : backup ? "Select a Srāva library backup" : "Select files for Srāva",
            Filter = xml ? "Rekordbox XML (*.xml)|*.xml" : backup ? "Srāva library (*.svara)|*.svara" : "All files (*.*)|*.*",
            Multiselect = !xml && !backup,
        };
        return files.ShowDialog(this) == DialogResult.OK ? files.FileNames : [];
    }

    private async void ServeRequest(object? sender, CoreWebView2WebResourceRequestedEventArgs args)
    {
        var deferral = args.GetDeferral();
        HttpResponseMessage? response = null;
        try
        {
            if (!IsAppPage(args.Request.Uri)) return;
            if (ForegroundRequests.Contains(new Uri(args.Request.Uri).AbsolutePath)) AllowSetForegroundWindow(-1);
            response = await service.ForwardAsync(args.Request, closing.Token);
            if (response.Headers.TryGetValues("X-Taal-Picker", out var picker))
            {
                var mode = picker.Single();
                response.Dispose();
                response = null;
                if (pickerOpen)
                {
                    args.Response = view.CoreWebView2.Environment.CreateWebResourceResponse(
                        new MemoryStream(Encoding.UTF8.GetBytes("{\"error\":\"Close the open file chooser and try again.\"}")),
                        409, "Conflict", "Content-Type: application/json\r\nCache-Control: no-store");
                    return;
                }
                pickerOpen = true;
                try { response = await service.PrepareAsync(mode, Pick(mode), closing.Token); }
                finally { pickerOpen = false; }
            }
            var body = await response.Content.ReadAsStreamAsync(closing.Token);
            var stream = new WebResponseStream(response, body);
            args.Response = view.CoreWebView2.Environment.CreateWebResourceResponse(stream, (int)response.StatusCode,
                response.ReasonPhrase ?? "Response", DesktopService.ResponseHeaders(response));
            response = null; // WebView2 now owns the response stream.
        }
        catch (Exception) when (!closing.IsCancellationRequested)
        {
            args.Response = view.CoreWebView2.Environment.CreateWebResourceResponse(
                new MemoryStream(Encoding.UTF8.GetBytes("{\"error\":\"Could not read the local library.\"}")),
                (int)HttpStatusCode.BadGateway, "Bad Gateway", "Content-Type: application/json\r\nCache-Control: no-store");
        }
        catch (Exception) when (closing.IsCancellationRequested) { }
        finally
        {
            response?.Dispose();
            if (!closing.IsCancellationRequested) deferral.Complete();
        }
    }

    private async void SaveDownload(object? sender, CoreWebView2DownloadStartingEventArgs args)
    {
        args.Handled = true;
        var deferral = args.GetDeferral();
        try
        {
            await Task.Yield();
            using var dialog = new SaveFileDialog { FileName = Path.GetFileName(args.ResultFilePath), AddExtension = false };
            if (!closing.IsCancellationRequested && dialog.ShowDialog(this) == DialogResult.OK) args.ResultFilePath = dialog.FileName;
            else args.Cancel = true;
        }
        finally { if (!closing.IsCancellationRequested) deferral.Complete(); }
    }

    // The page reports its layout and polarity, as it does to the macOS shell, and sends the window buttons.
    private void PageMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!IsAppPage(args.Source)) return;
        try
        {
            using var message = JsonDocument.Parse(args.WebMessageAsJson);
            var root = message.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("type", out var type)) return;
            switch (type.GetString())
            {
                case "window" when root.TryGetProperty("action", out var action) &&
                    action.GetString() is "minimize" or "maximize" or "close" or "resize":
                    WindowCommand(action.GetString()!);
                    break;
                case "shellPreferences" when root.TryGetProperty("mode", out var mode) &&
                    mode.GetString() is "linear" or "legacy" &&
                    root.TryGetProperty("light", out var polarity) &&
                    polarity.ValueKind is JsonValueKind.True or JsonValueKind.False:
                    headerHeight = mode.GetString() == "linear" ? 40 : 44;
                    light = polarity.GetBoolean();
                    ApplyTitleBar();
                    break;
            }
        }
        catch (JsonException) { }
    }

    private static string FramePath => Path.Combine(DesktopService.Home, "window.json");

    private sealed record Frame(int X, int Y, int Width, int Height, bool Maximized);

    private void RestoreFrame()
    {
        try
        {
            var frame = JsonSerializer.Deserialize<Frame>(File.ReadAllText(FramePath));
            if (frame is null) return;
            var bounds = new Rectangle(frame.X, frame.Y, frame.Width, frame.Height);
            // Skip a frame from a display that is no longer connected.
            if (bounds.Width < MinimumSize.Width || bounds.Height < MinimumSize.Height ||
                !Screen.AllScreens.Any(screen => screen.WorkingArea.IntersectsWith(bounds))) return;
            StartPosition = FormStartPosition.Manual;
            Bounds = bounds;
            if (frame.Maximized) WindowState = FormWindowState.Maximized;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (DesktopService.Pilot || e.Cancel || WindowState == FormWindowState.Minimized) return;
        var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        try
        {
            Directory.CreateDirectory(DesktopService.Home);
            File.WriteAllText(FramePath, JsonSerializer.Serialize(new Frame(bounds.X, bounds.Y, bounds.Width,
                bounds.Height, WindowState == FormWindowState.Maximized)));
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        closing.Cancel();
        view.Dispose();
        service.Dispose();
        closing.Dispose();
        base.OnFormClosed(e);
    }
}
