namespace Svara;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var instance = new Mutex(true, DesktopService.InstanceName, out var firstInstance);
        if (!firstInstance)
        {
            MessageBox.Show(DesktopService.ProductName + " is already open.", DesktopService.ProductName);
            return;
        }

        Application.Run(new TrialWindow());
    }
}
