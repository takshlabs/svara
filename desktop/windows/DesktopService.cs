using System.Diagnostics;
using System.IO.Pipes;
using System.Net.Http.Json;
using System.Security.Cryptography;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;

namespace Svara;

internal sealed class DesktopService : IDisposable
{
    internal static readonly Uri Origin = new("https://svara.invalid/");
    internal static readonly string Home = ShellHome();
#if SRAVA_APP
    // The app build matches the macOS app: the library lives in the default Svara folder and
    // the shell keeps its own web storage. The Dev build has separate web storage, as on macOS.
#if SRAVA_DEV
    internal const string ProductName = "Srāva Dev";
    internal const string InstanceName = @"Local\Srava Dev";
    private static string ShellHome() => Path.Combine(LocalData, "Svara Desktop Dev");
#else
    internal const string ProductName = "Srāva";
    internal const string InstanceName = @"Local\Srava";
    private static string ShellHome() => Path.Combine(LocalData, "Svara Desktop");
#endif
    internal static readonly bool Pilot = false;
#else
    internal const string ProductName = "Srāva Pilot";
    internal const string InstanceName = @"Local\TaalsamhitTrial";
    internal static readonly bool Pilot = true;

    private static string ShellHome()
    {
        var previous = Path.Combine(LocalData, "Taalsamhit Trial");
        return Directory.Exists(previous) ? previous : Path.Combine(LocalData, "Svara Pilot");
    }
#endif
    private static string LocalData => Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

    private static readonly HashSet<string> PrivateHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Connection", "Content-Length", "Host", "Keep-Alive", "Proxy-Connection", "TE", "Trailer",
        "Transfer-Encoding", "Upgrade", "X-Taal-Desktop", "X-Taal-Picker", "X-Taal-Picker-Result",
    };
    private readonly string pipe = "Svara-" + Guid.NewGuid().ToString("N");
    private readonly string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    private readonly HttpClient client;
    private Process? process;
    private readonly ProcessJob job = new();
    private readonly Queue<string> errors = new();
    private volatile bool stopping;

    // Occurs on a thread pool thread when the service stops while the window is open.
    internal event Action<string>? Stopped;

    internal DesktopService()
    {
        client = new HttpClient(new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            UseProxy = false,
            ConnectCallback = async (_, cancellationToken) =>
            {
                var connection = new NamedPipeClientStream(".", pipe, PipeDirection.InOut, PipeOptions.Asynchronous);
                try
                {
                    await connection.ConnectAsync(cancellationToken).ConfigureAwait(false);
                    return connection;
                }
                catch
                {
                    await connection.DisposeAsync().ConfigureAwait(false);
                    throw;
                }
            },
        })
        {
            // Previews transcode and large imports can take minutes before headers. Closing the window cancels requests.
            Timeout = Timeout.InfiniteTimeSpan,
        };
    }

    internal async Task StartAsync(CancellationToken cancellationToken)
    {
        var resources = Path.Combine(AppContext.BaseDirectory, "resources");
        var tools = Path.Combine(resources, "bin");
        var info = new ProcessStartInfo(NodePath(tools))
        {
            WorkingDirectory = resources,
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        info.ArgumentList.Add(Path.Combine(resources, "server", "main.mjs"));
        info.Environment["TAAL_DESKTOP_PIPE"] = @"\\.\pipe\" + pipe;
        info.Environment["TAAL_DESKTOP_TOKEN"] = token;
        if (Pilot) info.Environment["TAAL_HOME"] = Home;
        info.Environment["TAAL_PARENT"] = "1";
        // Google sign-in returns to the app through srava://auth/return only when this copy of
        // the app owns the link. The Dev build and a build that is not installed keep the browser page.
        info.Environment.Remove("SVARA_WINDOWS_RETURN");
        if (OwnsReturnLink) info.Environment["SVARA_WINDOWS_RETURN"] = "1";
        info.Environment["PATH"] = string.Join(Path.PathSeparator, SearchPath(tools));
        // NODE_OPTIONS, NODE_PATH, NODE_TLS_REJECT_UNAUTHORIZED and similar settings on the
        // user's machine change how the bundled Node loads code. The service never needs them.
        foreach (var key in info.Environment.Keys.Where(k => k.StartsWith("NODE_", StringComparison.OrdinalIgnoreCase)).ToList())
            info.Environment.Remove(key);

        process = Process.Start(info) ?? throw new InvalidOperationException("The local library could not start.");
        job.Add(process);
        process.ErrorDataReceived += (_, args) =>
        {
            if (args.Data is not { Length: > 0 }) return;
            lock (errors)
            {
                errors.Enqueue(args.Data);
                if (errors.Count > 40) errors.Dequeue();
            }
        };
        process.BeginErrorReadLine();
        var ready = await process.StandardOutput.ReadLineAsync(cancellationToken).AsTask()
            .WaitAsync(TimeSpan.FromSeconds(30), cancellationToken);
        if (ready != "ready")
        {
            // Let the stderr reader drain so the failure reason is available.
            if (process.HasExited) await process.WaitForExitAsync(cancellationToken);
            throw new InvalidOperationException(StartupError());
        }
        _ = process.StandardOutput.ReadToEndAsync(cancellationToken);
        // The macOS app closes with an error when the service stops. Keep the reason on disk.
        process.Exited += (_, _) =>
        {
            if (stopping) return;
            try { process.WaitForExit(); }
            catch (InvalidOperationException) { }
            if (stopping) return;
            var log = WriteErrorLog();
            Stopped?.Invoke(log is null ? "" : "\n\nDetails: " + log);
        };
        process.EnableRaisingEvents = true;
    }

    // The app build registers srava: for its install folder (app.nsi). Use the link only if it opens this copy.
    private static bool OwnsReturnLink
    {
        get
        {
#if SRAVA_APP && !SRAVA_DEV
            try
            {
                using var command = Registry.CurrentUser.OpenSubKey(@"Software\Classes\srava\shell\open\command");
                return command?.GetValue("") is string value &&
                    string.Equals(value, $"\"{Environment.ProcessPath}\" \"%1\"", StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception error) when (error is System.Security.SecurityException or UnauthorizedAccessException or IOException)
            {
                return false;
            }
#else
            return false;
#endif
        }
    }

    // The pilot bundles its tools. The app also uses Node.js and FFmpeg from the places the
    // macOS app searches: ~/.local/bin, the standard install folder and PATH.
    private static IEnumerable<string> SearchPath(string tools)
    {
        yield return tools;
        if (Pilot)
        {
            yield return Environment.GetEnvironmentVariable("PATH") ?? "";
            yield break;
        }
        yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin");
        yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs");
        yield return Environment.GetEnvironmentVariable("PATH") ?? "";
    }

    private static string NodePath(string tools)
    {
        var bundled = Path.Combine(tools, "node.exe");
        if (Pilot || File.Exists(bundled)) return bundled;
        return SearchPath(tools).SelectMany(paths => paths.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
            .Select(dir => Path.Combine(dir.Trim('"'), "node.exe"))
            .FirstOrDefault(File.Exists) ?? throw new InvalidOperationException("Install Node.js 22.13 or later.");
    }

    // Node ends a crash report with its version line, so report the error line and keep the full tail on disk.
    private string StartupError()
    {
        string[] lines;
        lock (errors) lines = [.. errors];
        if (lines.Length == 0) return "The local library could not start.";
        WriteErrorLog();
        var reason = lines.LastOrDefault(line => line.Contains("Error", StringComparison.Ordinal)) ?? lines[^1];
        return "The local library could not start.\n\n" + reason.Trim() +
            "\n\nDetails: " + Path.Combine(Home, "startup-error.log");
    }

    // Writes the last service errors to startup-error.log. Returns the path, or null if there is nothing to write.
    private string? WriteErrorLog()
    {
        string[] lines;
        lock (errors) lines = [.. errors];
        if (lines.Length == 0) return null;
        var path = Path.Combine(Home, "startup-error.log");
        try
        {
            Directory.CreateDirectory(Home);
            File.WriteAllLines(path, lines);
            return path;
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return null;
    }

    private HttpRequestMessage Request(string method, Uri uri)
    {
        var request = new HttpRequestMessage(new HttpMethod(method), new Uri("http://" + Origin.Host + uri.PathAndQuery));
        request.Headers.Add("X-Taal-Desktop", token);
        return request;
    }

    internal async Task<HttpResponseMessage> ForwardAsync(CoreWebView2WebResourceRequest incoming, CancellationToken cancellationToken)
    {
        using var request = Request(incoming.Method, new Uri(incoming.Uri));
        if (incoming.Content is Stream body) request.Content = new StreamContent(body);
        foreach (var header in incoming.Headers)
        {
            if (PrivateHeaders.Contains(header.Key)) continue;
            if (!request.Headers.TryAddWithoutValidation(header.Key, header.Value))
                request.Content?.Headers.TryAddWithoutValidation(header.Key, header.Value);
        }
        if (request.Content != null && incoming.Headers.Contains("Content-Length") &&
            long.TryParse(incoming.Headers.GetHeader("Content-Length"), out var length))
            request.Content.Headers.ContentLength = length;
        return await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
    }

    internal async Task<HttpResponseMessage> PrepareAsync(string mode, string[] paths, CancellationToken cancellationToken)
    {
        using var request = Request("POST", new Uri(Origin, "pick"));
        request.Headers.Add("X-Taal", "1");
        request.Headers.Add("X-Taal-Picker-Result", "1");
        request.Content = JsonContent.Create(new { mode, paths });
        return await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
    }

    internal static string ResponseHeaders(HttpResponseMessage response) => string.Concat(
        response.Headers.Concat(response.Content.Headers)
            .Where(header => !PrivateHeaders.Contains(header.Key) || header.Key.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
            .SelectMany(header => header.Value.Select(value => $"{header.Key}: {value}\r\n")));

    public void Dispose()
    {
        stopping = true;
        client.Dispose();
        if (process is not null)
        {
            process.StandardInput.Close();
            if (!process.WaitForExit(1500)) process.Kill(entireProcessTree: true);
            process.Dispose();
        }
        // Node exits without waiting for FFmpeg. Closing the job ends any remaining helpers.
        job.Dispose();
    }
}
