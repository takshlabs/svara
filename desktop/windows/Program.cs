namespace Svara;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var instance = new Mutex(true, @"Local\TaalsamhitTrial", out var firstInstance);
        if (!firstInstance)
        {
            MessageBox.Show("Svara Pilot is already open.", "Svara Pilot");
            return;
        }

        Application.Run(new TrialWindow());
    }
}
