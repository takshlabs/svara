using System.Runtime.InteropServices;

namespace Svara;

internal static class Program
{
    private const int AnyProcess = -1; // ASFW_ANY

    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        // The browser opens srava://billing/return after checkout and srava://auth/return after Google sign-in.
        var link = !DesktopService.Pilot && args.Length == 1 ? args[0].TrimEnd('/') : null;
        var billingReturn = link == "srava://billing/return";
        var billingEvent = DesktopService.InstanceName + " Billing Return";
        var activateEvent = DesktopService.InstanceName + " Activate";
        using var instance = new Mutex(true, DesktopService.InstanceName, out var firstInstance);
        if (!firstInstance)
        {
            // This process started from the browser or the Start menu, so Windows lets it give the
            // foreground to the open window. Without this, Windows only flashes the taskbar button.
            AllowSetForegroundWindow(AnyProcess);
            if (EventWaitHandle.TryOpenExisting(billingReturn ? billingEvent : activateEvent, out var signal))
                using (signal) signal.Set();
            return;
        }

        using var window = new TrialWindow();
        using var billing = new EventWaitHandle(false, EventResetMode.AutoReset, billingEvent);
        using var activate = new EventWaitHandle(false, EventResetMode.AutoReset, activateEvent);
        var waits = new[]
        {
            Listen(billing, window, window.BillingReturn),
            Listen(activate, window, window.ComeToFront),
        };
        if (billingReturn) window.Shown += (_, _) => window.BillingReturn();
        try { Application.Run(window); }
        finally { foreach (var wait in waits) wait.Unregister(null); }
    }

    private static RegisteredWaitHandle Listen(WaitHandle signal, TrialWindow window, Action action) =>
        ThreadPool.RegisterWaitForSingleObject(signal, (_, _) =>
        {
            if (!window.IsHandleCreated || window.IsDisposed) return;
            try { window.BeginInvoke(action); }
            catch (InvalidOperationException) { }
        }, null, Timeout.Infinite, false);

    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(int processId);
}
