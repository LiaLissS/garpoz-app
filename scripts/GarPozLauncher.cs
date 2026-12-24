using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

[assembly: AssemblyTitle("GarPoz")]
[assembly: AssemblyProduct("GarPoz")]
[assembly: AssemblyDescription("Acceso directo actualizable a GarPoz (punto de venta en linea)")]
[assembly: AssemblyCompany("GARPOZ")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

// GarPoz: lanzador para Windows.
// Abre la version publicada de GarPoz en una ventana independiente (modo app) usando
// Microsoft Edge o Google Chrome. Siempre carga la ultima version en linea, por lo que
// se actualiza automaticamente sin reinstalar nada.
internal static class GarPozLauncher
{
    private const string Url = "https://lialisss.github.io/garpoz-app/";

    [STAThread]
    private static int Main()
    {
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        string[] candidates = new string[]
        {
            Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(local, @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(local, @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(local, @"Chromium\Application\chrome.exe"),
        };

        foreach (string exe in candidates)
        {
            if (!File.Exists(exe)) continue;
            try
            {
                ProcessStartInfo info = new ProcessStartInfo();
                info.FileName = exe;
                info.Arguments = "--app=" + Url;
                info.UseShellExecute = false;
                Process.Start(info);
                return 0;
            }
            catch
            {
                // Probar el siguiente navegador disponible.
            }
        }

        // Si no se encontro Edge/Chrome, abrir en el navegador predeterminado.
        try
        {
            ProcessStartInfo fallback = new ProcessStartInfo();
            fallback.FileName = Url;
            fallback.UseShellExecute = true;
            Process.Start(fallback);
            return 0;
        }
        catch
        {
            return 1;
        }
    }
}
