namespace Taalsamhit;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var instance = new Mutex(true, @"Local\TaalsamhitTrial", out var firstInstance);
        if (!firstInstance)
        {
            MessageBox.Show("Taalsamhit Trial is already open.", "Taalsamhit Trial");
            return;
        }

        Application.Run(new TrialWindow());
    }
}
