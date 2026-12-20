using System.Diagnostics;
using System.IO.Pipes;
using System.Net.Http.Json;
using System.Security.Cryptography;
using Microsoft.Web.WebView2.Core;

namespace Svara;

internal sealed class DesktopService : IDisposable
{
    internal static readonly Uri Origin = new("https://svara.invalid/");
    internal static readonly string Home = PilotHome();

    private static string PilotHome()
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var previous = Path.Combine(local, "Taalsamhit Trial");
        return Directory.Exists(previous) ? previous : Path.Combine(local, "Svara Pilot");
    }

    private static readonly HashSet<string> PrivateHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Connection", "Content-Length", "Host", "Keep-Alive", "Proxy-Connection", "TE", "Trailer",
        "Transfer-Encoding", "Upgrade", "X-Taal-Desktop", "X-Taal-Picker", "X-Taal-Picker-Result",
    };
    private readonly string pipe = "Svara-" + Guid.NewGuid().ToString("N");
    private readonly string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    private readonly HttpClient client;
    private Process? process;
    private string? lastError;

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
        });
    }

    internal async Task StartAsync(CancellationToken cancellationToken)
    {
        var resources = Path.Combine(AppContext.BaseDirectory, "resources");
        var tools = Path.Combine(resources, "bin");
        var info = new ProcessStartInfo(Path.Combine(tools, "node.exe"))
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
        info.Environment["TAAL_HOME"] = Home;
        info.Environment["TAAL_PARENT"] = "1";
        info.Environment["PATH"] = tools + Path.PathSeparator + Environment.GetEnvironmentVariable("PATH");
        info.Environment.Remove("NODE_OPTIONS");
        info.Environment.Remove("NODE_PATH");

        process = Process.Start(info) ?? throw new InvalidOperationException("The local library could not start.");
        process.ErrorDataReceived += (_, args) => { if (args.Data is { Length: > 0 }) lastError = args.Data; };
        process.BeginErrorReadLine();
        var ready = await process.StandardOutput.ReadLineAsync(cancellationToken).AsTask()
            .WaitAsync(TimeSpan.FromSeconds(30), cancellationToken);
        if (ready != "ready") throw new InvalidOperationException(lastError ?? "The local library could not start.");
        _ = process.StandardOutput.ReadToEndAsync(cancellationToken);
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
        client.Dispose();
        if (process is null) return;
        process.StandardInput.Close();
        if (!process.WaitForExit(1500)) process.Kill(entireProcessTree: true);
        process.Dispose();
    }
}
