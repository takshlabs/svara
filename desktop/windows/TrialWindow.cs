using System.Diagnostics;
using System.Net;
using System.Text;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Svara;

internal sealed class TrialWindow : Form
{
    private static readonly Size LicenseSize = new(500, 405);
    private readonly DesktopService service = new();
    private readonly CancellationTokenSource closing = new();
    private readonly WebView2 view = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly Label startup = new()
    {
        Dock = DockStyle.Fill,
        TextAlign = ContentAlignment.MiddleCenter,
        ForeColor = Color.White,
        Text = "Opening Svara…",
    };
    private bool showingLicense = true;
    private bool pickerOpen;

    internal TrialWindow()
    {
        Text = "Svara Pilot";
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(16, 16, 24);
        ClientSize = LicenseSize;
        MinimumSize = new Size(355, 340);
        var icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        if (icon != null) Icon = icon;
        Controls.Add(startup);
        Controls.Add(view);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            await EnsureRuntimeAsync();
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(DesktopService.Home, "WebView2"));
            if (closing.IsCancellationRequested) return;
            await view.EnsureCoreWebView2Async(environment);
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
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
            core.ProcessFailed += RendererFailed;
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
            MessageBox.Show(this, error.Message, "Svara could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
        catch (OperationCanceledException) when (closing.IsCancellationRequested) { }
    }

    private readonly Queue<DateTime> reloads = new();

    // A crashed or hung page renderer leaves a blank window. Reload it, but stop after
    // repeated failures so a page that always crashes does not loop.
    private void RendererFailed(object? sender, CoreWebView2ProcessFailedEventArgs args)
    {
        if (closing.IsCancellationRequested) return;
        if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
        {
            MessageBox.Show(this, "The Windows display runtime stopped. Open Svara again.", "Svara",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return;
        }
        if (args.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.RenderProcessExited
            or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)) return;
        var now = DateTime.UtcNow;
        while (reloads.Count > 0 && now - reloads.Peek() > TimeSpan.FromMinutes(1)) reloads.Dequeue();
        if (reloads.Count >= 3) return;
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

        startup.Text = "Installing the Windows display runtime…";
        var info = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "MicrosoftEdgeWebview2Setup.exe"))
        {
            Arguments = "/silent /install",
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        using var installer = Process.Start(info) ?? throw new InvalidOperationException("The Windows display runtime could not start.");
        await installer.WaitForExitAsync(closing.Token);
        if (installer.ExitCode != 0)
            throw new InvalidOperationException("The Windows display runtime could not be installed. Check your internet connection and open Svara again.");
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
                startup.Text = "Svara could not load. Close the window and try again.";
            return;
        }
        view.Visible = true;
        view.BringToFront();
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
        ClientSize = locked ? LicenseSize : new Size(workArea.Width - 40, workArea.Height - 65);
        CenterToScreen();
    }

    private string[] Pick(string mode)
    {
        if (mode is "folder" or "music-folder")
        {
            using var dialog = new FolderBrowserDialog { Description = "Select a music folder" };
            return dialog.ShowDialog(this) == DialogResult.OK ? [dialog.SelectedPath] : [];
        }
        var xml = mode == "rekordbox-xml";
        var backup = mode == "library-backup";
        using var files = new OpenFileDialog
        {
            Title = xml ? "Select a Rekordbox XML file" : backup ? "Select a Svara library backup" : "Select files for Svara",
            Filter = xml ? "Rekordbox XML (*.xml)|*.xml" : backup ? "Svara library (*.svara)|*.svara" : "All files (*.*)|*.*",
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

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        closing.Cancel();
        view.Dispose();
        service.Dispose();
        closing.Dispose();
        base.OnFormClosed(e);
    }
}
