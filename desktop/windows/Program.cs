namespace Svara;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var billingReturn = !DesktopService.Pilot && args.Length == 1 && args[0] == "srava://billing/return";
        var eventName = DesktopService.InstanceName + " Billing Return";
        using var instance = new Mutex(true, DesktopService.InstanceName, out var firstInstance);
        if (!firstInstance)
        {
            if (billingReturn)
            {
                if (EventWaitHandle.TryOpenExisting(eventName, out var signal))
                    using (signal) signal.Set();
            }
            else
                MessageBox.Show(DesktopService.ProductName + " is already open.", DesktopService.ProductName);
            return;
        }

        using var window = new TrialWindow();
        using var received = new EventWaitHandle(false, EventResetMode.AutoReset, eventName);
        var wait = ThreadPool.RegisterWaitForSingleObject(received, (_, _) =>
        {
            if (!window.IsHandleCreated || window.IsDisposed) return;
            try { window.BeginInvoke(new Action(window.BillingReturn)); }
            catch (InvalidOperationException) { }
        }, null, Timeout.Infinite, false);
        if (billingReturn) window.Shown += (_, _) => window.BillingReturn();
        try { Application.Run(window); }
        finally { wait.Unregister(null); }
    }
}
