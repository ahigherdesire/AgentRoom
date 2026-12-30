using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

public sealed class AgentWindow : Form
{
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int key, ref int value, int size);

    readonly string runtime, home;
    readonly bool test;
    readonly WebView2 view = new WebView2();
    readonly Label status = new Label();
    readonly Process worker = new Process();
    bool ready, closing, checking, started;
    int result;
    Uri origin;

    public static int Run(string home, string runtime, EventWaitHandle activate, bool test)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(runtime);
        using (var window = new AgentWindow(home, runtime, test))
        {
            var listener = ThreadPool.RegisterWaitForSingleObject(activate, delegate {
                if (window.IsHandleCreated && !window.IsDisposed)
                    window.BeginInvoke(new Action(window.RestoreWindow));
            }, null, Timeout.Infinite, false);
            try { Application.Run(window); }
            finally { listener.Unregister(null); window.StopWorker(); }
            return window.result;
        }
    }

    AgentWindow(string home, string runtime, bool test)
    {
        this.home = home;
        this.runtime = runtime;
        this.test = test;
        Text = "AgentRoom";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(760, 580);
        var area = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(1440, area.Width), Math.Min(940, area.Height));
        if (test) { Opacity = 0; ShowInTaskbar = false; }
        BackColor = Color.FromArgb(18, 22, 25);
        view.DefaultBackgroundColor = BackColor;
        view.Dock = DockStyle.Fill;
        status.Text = "Opening AgentRoom…";
        status.TextAlign = ContentAlignment.MiddleCenter;
        status.Dock = DockStyle.Fill;
        status.Font = new Font("Segoe UI", 12);
        status.ForeColor = Color.Gainsboro;
        Controls.Add(view);
        Controls.Add(status);
        status.BringToFront();
    }

    void RestoreWindow()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    string DataFolder()
    {
        if (test) return Path.Combine(Path.GetTempPath(), "AgentRoom-check-" + Guid.NewGuid().ToString("N"));
        string configured = Environment.GetEnvironmentVariable("AGENTROOM_DATA");
        string file = Path.Combine(home, "data-location.txt");
        if (String.IsNullOrWhiteSpace(configured) && File.Exists(file)) configured = File.ReadAllText(file).Trim();
        if (String.IsNullOrWhiteSpace(configured)) return Path.Combine(home, "Data");
        if (!Path.IsPathRooted(configured) || !Directory.Exists(configured))
            throw new IOException("The configured AgentRoom data folder is unavailable. Check AGENTROOM_DATA or " + file);
        return Path.GetFullPath(configured);
    }

    async Task<string> StartWorker()
    {
        var info = new ProcessStartInfo(Path.Combine(runtime,"node.exe"), "desktop/worker.js") {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = runtime,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        info.EnvironmentVariables["PATH"] = runtime + Path.PathSeparator + info.EnvironmentVariables["PATH"];
        info.EnvironmentVariables["AGENTROOM_DATA"] = DataFolder();
        if (test) info.EnvironmentVariables.Remove("AGENTROOM_PROJECT");
        worker.StartInfo = info;
        worker.EnableRaisingEvents = true;
        worker.Exited += delegate {
            if (ready && !closing && IsHandleCreated)
                BeginInvoke(new Action(delegate { if (!closing) Fail("The local service stopped. Reopen AgentRoom."); }));
        };
        started = worker.Start();
        worker.BeginErrorReadLine();
        var read = worker.StandardOutput.ReadLineAsync();
        if (await Task.WhenAny(read, Task.Delay(25000)) != read) throw new TimeoutException("Timed out starting AgentRoom.");
        string[] fields = ((await read) ?? "").Split('\t');
        if (fields.Length == 2 && fields[0] == "error") throw new IOException(fields[1]);
        if (fields.Length != 2 || !Uri.TryCreate(fields[0], UriKind.Absolute, out origin) ||
            origin.Scheme != "http" || origin.Host != "127.0.0.1" || fields[1].Length != 64)
            throw new IOException("AgentRoom could not start its local service. Check the installation and data folder.");
        return fields[1];
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        int dark = 1;
        DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
        try
        {
            string secret = await StartWorker();
            if (closing) return;
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(home, test ? "TestView" : "WebView"));
            if (closing) return;
            await view.EnsureCoreWebView2Async(env);
            if (closing) return;
            var web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsWebMessageEnabled = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.PermissionRequested += (sender, a) => a.State = CoreWebView2PermissionState.Deny;
            web.NavigationStarting += (sender, a) => {
                Uri target;
                a.Cancel = !Uri.TryCreate(a.Uri, UriKind.Absolute, out target) ||
                    target.Scheme != origin.Scheme || target.Host != origin.Host || target.Port != origin.Port;
            };
            web.NewWindowRequested += (sender, a) => {
                a.Handled = true;
                Uri target;
                if (a.IsUserInitiated && Uri.TryCreate(a.Uri, UriKind.Absolute, out target)
                    && (target.Scheme == "https" || target.Scheme == "http"))
                {
                    try { Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true }); }
                    catch (Win32Exception) { MessageBox.Show(this, "Could not open your default browser.", "AgentRoom"); }
                }
            };
            web.DocumentTitleChanged += delegate { Text = web.DocumentTitle; };
            web.NavigationCompleted += Loaded;
            var cookie = web.CookieManager.CreateCookie("AgentRoom" + origin.Port, secret, origin.Host, "/");
            cookie.IsHttpOnly = true;
            cookie.IsSecure = false;
            cookie.SameSite = CoreWebView2CookieSameSiteKind.Strict;
            web.CookieManager.AddOrUpdateCookie(cookie);
            web.Navigate(origin.AbsoluteUri);
        }
        catch (WebView2RuntimeNotFoundException) { Fail("Install the Microsoft Edge WebView2 Runtime, then reopen AgentRoom."); }
        catch (Exception err) { Fail(err.GetBaseException().Message); }
    }

    async void Loaded(object sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (closing || ready) return;
        if (!e.IsSuccess) { Fail("Could not open the desktop view. " + e.WebErrorStatus); return; }
        try
        {
            await WaitFor("document.querySelector('#chats [aria-current]') && document.querySelectorAll('#agents .agent').length===2");
            if (closing) return;
            ready = true;
            status.Visible = false;
            view.Focus();
            if (test)
            {
                await view.ExecuteScriptAsync("document.getElementById('open-files').click()");
                await WaitFor("document.querySelector('#entries .entry')");
                await view.ExecuteScriptAsync("document.querySelector('#entries .entry').click()");
                await WaitFor("document.querySelector('.source-file').textContent.includes('function search')");
                await view.ExecuteScriptAsync("document.getElementById('preview-close').click();document.getElementById('task-toggle').click()");
                await WaitFor("document.querySelectorAll('#task-items input').length===3");
                await view.ExecuteScriptAsync("document.getElementById('providers').click()");
                await WaitFor("document.getElementById('api-id')?.value==='deepseek' && document.getElementById('api-secret')?.type==='password'");
                Console.WriteLine("AgentRoom desktop UI, local session, task board, API model setup and file viewer passed.");
                closing = true;
                Close();
            }
        }
        catch (Exception err) { Fail(err.GetBaseException().Message); }
    }

    async Task WaitFor(string condition)
    {
        for (int i = 0; i < 150 && !closing; i++)
        {
            if (await view.ExecuteScriptAsync("Boolean(" + condition + ")") == "true") return;
            await Task.Delay(100);
        }
        if (!closing) throw new TimeoutException("The desktop view did not finish loading." + (test ? " " + condition : ""));
    }

    void Fail(string message)
    {
        if (closing) return;
        closing = true;
        result = 1;
        if (test) Console.Error.WriteLine(message);
        else MessageBox.Show(this, message, "AgentRoom", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        if (closing || !ready || e.CloseReason != CloseReason.UserClosing)
        {
            closing = true;
            base.OnFormClosing(e);
            return;
        }
        e.Cancel = true;
        if (checking) return;
        checking = true;
        bool active = true;
        try { active = await view.ExecuteScriptAsync("!document.getElementById('stop').hidden") != "false"; }
        catch (Exception) { }
        checking = false;
        if (!active || MessageBox.Show(this, "Closing AgentRoom will stop the agents. Close anyway?",
            "Work in progress", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes)
        {
            closing = true;
            BeginInvoke(new Action(Close));
        }
    }

    void StopWorker()
    {
        closing = true;
        try
        {
            if (started && !worker.HasExited)
            {
                worker.StandardInput.Close();
                if (!worker.WaitForExit(10000)) worker.Kill();
            }
        }
        catch (InvalidOperationException) { }
        catch (IOException) { }
        finally { worker.Dispose(); }
    }
}
