using System;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("AgentRoom")]
[assembly: AssemblyProduct("AgentRoom")]
[assembly: AssemblyDescription("Local workspace for Claude Code and Codex CLI")]
[assembly: AssemblyVersion("2.1.0.0")]

internal static class Bootstrap
{
    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool test = Array.IndexOf(args, "--self-test") >= 0;
        bool first;
        string channel = @"Local\AgentRoom.Desktop" + (test ? ".Test" : "");
        using (var single = new Mutex(true, channel, out first))
        using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset, channel + ".Show"))
        {
            if (!first) { activate.Set(); return test ? 2 : 0; }
            try
            {
                string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgentRoom");
                string runtime = Install(home, test);
                var type = Assembly.LoadFrom(Path.Combine(runtime, "AgentRoom.Window.dll")).GetType("AgentWindow", true);
                return (int)type.GetMethod("Run").Invoke(null, new object[] { home, runtime, activate, test });
            }
            catch (Exception ex)
            {
                string error = ex.GetBaseException().Message;
                if (test) Console.Error.WriteLine(error);
                else MessageBox.Show(error, "AgentRoom could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }
    }

    static string Install(string home, bool test)
    {
        string parent = Path.Combine(home, "runtime");
        string folder = Path.Combine(parent, Bundle.Hash.Substring(0, 20));
        if (File.Exists(Path.Combine(folder, "ready"))) return folder;
        Directory.CreateDirectory(parent);
        Action extract = delegate {
            string stage = Path.Combine(parent, Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(stage);
            using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            using (var sha = SHA256.Create())
            {
                string hash = BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "");
                if (hash != Bundle.Hash) throw new InvalidDataException("Damaged package. Download AgentRoom.exe again.");
                data.Position = 0;
                using (var zip = new ZipArchive(data, ZipArchiveMode.Read)) zip.ExtractToDirectory(stage);
            }
            File.WriteAllText(Path.Combine(stage, "ready"), Bundle.Hash);
            try { Directory.Move(stage, folder); }
            catch (IOException) { if (!File.Exists(Path.Combine(folder, "ready"))) throw; }
        };
        if (test) extract();
        else using (var splash = new Form())
        {
            splash.FormBorderStyle = FormBorderStyle.FixedDialog;
            splash.ControlBox = false;
            splash.StartPosition = FormStartPosition.CenterScreen;
            splash.BackColor = Color.FromArgb(26, 30, 33);
            splash.ForeColor = Color.White;
            splash.Font = new Font("Segoe UI", 11);
            splash.ClientSize = new Size(382, 100);
            splash.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var image = new PictureBox { Image = splash.Icon.ToBitmap(), Left = 24, Top = 29, SizeMode = PictureBoxSizeMode.AutoSize };
            splash.Controls.Add(image);
            splash.Controls.Add(new Label { Text = "Preparing AgentRoom…", Left = 74, Top = 32, Width = 280 });
            splash.Controls.Add(new ProgressBar { Dock = DockStyle.Bottom, Style = ProgressBarStyle.Marquee, Height = 5 });
            Exception failure = null;
            splash.Shown += async delegate {
                try { await Task.Run(extract); }
                catch (Exception err) { failure = err; }
                splash.Close();
            };
            splash.ShowDialog();
            if (failure != null) throw failure;
        }
        return folder;
    }
}
