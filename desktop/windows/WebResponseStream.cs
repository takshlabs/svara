namespace Taalsamhit;

internal sealed class WebResponseStream(HttpResponseMessage response, Stream content) : Stream
{
    private HttpResponseMessage? owner = response;
    private readonly long? length = response.Content.Headers.ContentLength;
    private long read;

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => length ?? throw new NotSupportedException();
    public override long Position { get => read; set => throw new NotSupportedException(); }

    public override int Read(byte[] buffer, int offset, int count)
    {
        if (owner is null || count == 0) return 0;
        var bytes = content.Read(buffer, offset, count);
        read += bytes;
        if (bytes == 0 || read == length) Dispose();
        return bytes;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) Interlocked.Exchange(ref owner, null)?.Dispose();
        base.Dispose(disposing);
    }

    public override void Flush() { }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
