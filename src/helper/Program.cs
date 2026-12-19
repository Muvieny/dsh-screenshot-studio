using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace DshScreenshotStudio
{
    internal static class Native
    {
        public const int SW_HIDE = 0;
        public const int SW_SHOW = 5;
        public const int SW_MINIMIZE = 6;
        public const int SW_RESTORE = 9;

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int command);

        [DllImport("user32.dll")]
        public static extern bool ShowWindowAsync(IntPtr hWnd, int command);

        [DllImport("user32.dll")]
        public static extern bool CloseWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern IntPtr GetShellWindow();

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("dwmapi.dll")]
        public static extern int DwmFlush();

    }

    internal sealed class SelectionOverlay : Form
    {
        private readonly Bitmap _frozen;
        private readonly Rectangle _screen;
        private readonly Font _labelFont;
        private readonly Font _hintFont;
        private Point _start;
        private Point _current;
        private bool _dragging;
        private volatile bool _ownerCancelRequested;

        public Rectangle SelectedScreenRect = Rectangle.Empty;
        public bool SelectionAccepted;

        public SelectionOverlay(Bitmap frozen, Rectangle screen)
        {
            _frozen = frozen;
            _screen = screen;
            _labelFont = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular, GraphicsUnit.Point);
            _hintFont = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Regular, GraphicsUnit.Point);

            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Bounds = screen;
            AutoScaleMode = AutoScaleMode.None;
            TopMost = true;
            ShowInTaskbar = false;
            KeyPreview = true;
            Text = "DSH Screenshot Studio";
            BackColor = Color.FromArgb(8, 11, 18);
            Cursor = Cursors.Cross;
            SetStyle(
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.UserPaint |
                ControlStyles.OptimizedDoubleBuffer |
                ControlStyles.ResizeRedraw,
                true);
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW: keep the capture UI out of Alt+Tab.
                return cp;
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            Activate();
            Native.SetForegroundWindow(Handle);
            Invalidate();
            if (_ownerCancelRequested)
            {
                BeginInvoke(new Action(CancelFromOwner));
            }
        }

        // Called by the stdin watcher when the Host request is cancelled. If the
        // window handle is not ready yet, OnShown closes the dialog after it appears.
        public void RequestOwnerCancel()
        {
            _ownerCancelRequested = true;
            try
            {
                if (IsHandleCreated && !IsDisposed)
                {
                    if (InvokeRequired) BeginInvoke(new Action(CancelFromOwner));
                    else CancelFromOwner();
                }
            }
            catch
            {
                // The overlay may already be closing.
            }
        }

        private void CancelFromOwner()
        {
            if (IsDisposed || Disposing) return;
            _dragging = false;
            SelectionAccepted = false;
            SelectedScreenRect = Rectangle.Empty;
            DialogResult = DialogResult.Cancel;
            Close();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _labelFont.Dispose();
                _hintFont.Dispose();
            }
            base.Dispose(disposing);
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (e.KeyCode == Keys.Escape)
            {
                DialogResult = DialogResult.Cancel;
                Close();
            }
        }

        private Rectangle ClampRect(Rectangle r)
        {
            Rectangle bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);
            return Rectangle.Intersect(r, bounds);
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Right)
            {
                DialogResult = DialogResult.Cancel;
                Close();
                return;
            }
            if (e.Button != MouseButtons.Left) return;

            _dragging = true;
            _start = e.Location;
            _current = e.Location;
            Invalidate();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            _current = e.Location;
            Invalidate();
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (!_dragging || e.Button != MouseButtons.Left) return;
            _dragging = false;
            _current = e.Location;
            Rectangle local = LocalSelectionRect();
            if (local.Width >= 4 && local.Height >= 4)
            {
                SelectedScreenRect = new Rectangle(
                    _screen.Left + local.Left,
                    _screen.Top + local.Top,
                    local.Width,
                    local.Height);
                SelectionAccepted = true;
                DialogResult = DialogResult.OK;
                Close();
            }
            else
            {
                Invalidate();
            }
        }

        private Rectangle LocalSelectionRect()
        {
            int x = Math.Min(_start.X, _current.X);
            int y = Math.Min(_start.Y, _current.Y);
            int w = Math.Abs(_current.X - _start.X);
            int h = Math.Abs(_current.Y - _start.Y);
            return ClampRect(new Rectangle(x, y, w, h));
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;

            DrawFrozen(g);

            using (SolidBrush veil = new SolidBrush(Color.FromArgb(116, 7, 10, 16)))
            {
                g.FillRectangle(veil, ClientRectangle);
            }

            if (!_dragging)
            {
                Point localPoint = _current;
                using (Pen cross = new Pen(Color.FromArgb(130, 255, 255, 255), 1f))
                using (SolidBrush dot = new SolidBrush(Color.FromArgb(190, 255, 255, 255)))
                {
                    g.DrawLine(cross, localPoint.X, 0, localPoint.X, ClientSize.Height);
                    g.DrawLine(cross, 0, localPoint.Y, ClientSize.Width, localPoint.Y);
                    g.FillEllipse(dot, localPoint.X - 2, localPoint.Y - 2, 4, 4);
                }
                DrawTopHint(g, "框选截图  ·  按住鼠标左键拖动选择区域  ·  右键 / Esc 取消");
                return;
            }

            Rectangle highlight = LocalSelectionRect();
            if (highlight.Width <= 0 || highlight.Height <= 0) return;

            g.SetClip(highlight, CombineMode.Intersect);
            DrawFrozen(g);
            g.ResetClip();

            using (Pen border = new Pen(Color.FromArgb(102, 183, 255), 2f))
            using (Pen outer = new Pen(Color.FromArgb(150, 8, 18, 36), 1f))
            {
                Rectangle inner = highlight;
                inner.Inflate(-1, -1);
                g.DrawRectangle(outer, inner);
                g.DrawRectangle(border, highlight.X, highlight.Y, highlight.Width - 1, highlight.Height - 1);
                DrawCornerMarks(g, highlight);
            }

            DrawCaption(g, highlight, highlight.Width + " × " + highlight.Height);
            DrawTopHint(g, "框选截图  ·  松开鼠标确认  ·  右键 / Esc 取消");
        }

        private void DrawFrozen(Graphics g)
        {
            g.DrawImage(
                _frozen,
                new Rectangle(0, 0, _frozen.Width, _frozen.Height),
                0,
                0,
                _frozen.Width,
                _frozen.Height,
                GraphicsUnit.Pixel);
        }

        private static void DrawCornerMarks(Graphics g, Rectangle r)
        {
            using (Pen p = new Pen(Color.White, 3f))
            {
                int len = Math.Min(12, Math.Min(r.Width, r.Height) / 3);
                if (len < 4) return;
                g.DrawLine(p, r.Left, r.Top, r.Left + len, r.Top);
                g.DrawLine(p, r.Left, r.Top, r.Left, r.Top + len);
                g.DrawLine(p, r.Right - 1, r.Top, r.Right - len - 1, r.Top);
                g.DrawLine(p, r.Right - 1, r.Top, r.Right - 1, r.Top + len);
                g.DrawLine(p, r.Left, r.Bottom - 1, r.Left + len, r.Bottom - 1);
                g.DrawLine(p, r.Left, r.Bottom - 1, r.Left, r.Bottom - len - 1);
                g.DrawLine(p, r.Right - 1, r.Bottom - 1, r.Right - len - 1, r.Bottom - 1);
                g.DrawLine(p, r.Right - 1, r.Bottom - 1, r.Right - 1, r.Bottom - len - 1);
            }
        }

        private void DrawCaption(Graphics g, Rectangle target, string text)
        {
            if (String.IsNullOrEmpty(text)) return;
            Size measured = TextRenderer.MeasureText(text, _labelFont);
            int w = measured.Width + 18;
            int h = measured.Height + 8;
            int x = target.Left;
            int y = target.Bottom + 8;
            if (x + w > ClientSize.Width - 8) x = ClientSize.Width - w - 8;
            if (x < 8) x = 8;
            if (y + h > ClientSize.Height - 8) y = target.Top - h - 8;
            if (y < 8) y = Math.Max(8, target.Top + 8);
            using (SolidBrush bg = new SolidBrush(Color.FromArgb(228, 15, 23, 42)))
            {
                g.FillRectangle(bg, x, y, w, h);
            }
            TextRenderer.DrawText(g, text, _labelFont, new Point(x + 9, y + 4), Color.White, TextFormatFlags.NoPadding);
        }

        private void DrawTopHint(Graphics g, string text)
        {
            Size measured = TextRenderer.MeasureText(text, _hintFont);
            int w = measured.Width + 30;
            int h = measured.Height + 16;
            int x = Math.Max(8, (ClientSize.Width - w) / 2);
            int y = 22;
            using (SolidBrush bg = new SolidBrush(Color.FromArgb(228, 15, 23, 42)))
            {
                g.FillRectangle(bg, x, y, w, h);
            }
            TextRenderer.DrawText(g, text, _hintFont, new Point(x + 15, y + 8), Color.White, TextFormatFlags.NoPadding);
        }
    }

    internal static class Program
    {
        private const int MAX_PNG_BYTES = 50 * 1024 * 1024;
        private const long MAX_PIXELS = 64000000L;

        private enum WindowAction
        {
            None,
            Hidden,
            Minimized,
        }

        private sealed class ControlledWindow
        {
            public IntPtr Handle;
            public WindowAction Action;
        }

        private static string _dshExecutable = "DeepSeek Harness.exe";
        private static bool _browserClient = false;
        private static readonly List<ControlledWindow> ControlledWindows = new List<ControlledWindow>();
        private static IntPtr _foregroundBeforeHide = IntPtr.Zero;
        private static SelectionOverlay _activeOverlay;
        private static readonly ManualResetEvent OverlayReady = new ManualResetEvent(false);

        [STAThread]
        private static int Main(string[] args)
        {
            string mode = args.Length > 0 ? args[0].ToLowerInvariant() : "";
            for (int i = 1; i < args.Length; i++)
            {
                if (args[i] == "--exe" && i + 1 < args.Length)
                {
                    string supplied = args[++i];
                    if (!String.IsNullOrEmpty(supplied)) _dshExecutable = Path.GetFileName(supplied);
                }
                else if (args[i] == "--client" && i + 1 < args.Length)
                {
                    _browserClient = String.Equals(args[++i], "browser", StringComparison.OrdinalIgnoreCase);
                }
            }

            if (mode == "probe-windows")
            {
                try
                {
                    EnableDpiAwareness();
                    Console.Error.WriteLine("VISIBLE_DSH_WINDOWS: " + CountVisibleDshWindows());
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("ERROR: " + ex.GetType().Name + ": " + ex.Message);
                    return 1;
                }
            }

            if (mode != "region")
            {
                Console.Error.WriteLine("ERROR: expected mode: region");
                return 2;
            }

            try
            {
                EnableDpiAwareness();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);

                StartOwnerWatcher();
                bool success = CaptureRegion();
                if (!success)
                {
                    Console.Error.WriteLine("ERROR: screenshot cancelled");
                    return 3;
                }
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("ERROR: " + ex.GetType().Name + ": " + ex.Message);
                return 1;
            }
            finally
            {
                RestoreDshWindows();
            }
        }

        private static void StartOwnerWatcher()
        {
            Thread watcher = new Thread(delegate()
            {
                try
                {
                    // The Host keeps stdin open for the lifetime of the helper and
                    // closes it when the HTTP request is aborted or the plugin unloads.
                    using (Stream stdin = Console.OpenStandardInput())
                    {
                        byte[] buffer = new byte[128];
                        while (stdin.Read(buffer, 0, buffer.Length) > 0)
                        {
                            // No control messages are expected: EOF is the cancel signal.
                        }
                    }
                }
                catch
                {
                    // A closed or unavailable pipe is treated as owner cancellation.
                }

                try
                {
                    if (OverlayReady.WaitOne(60000))
                    {
                        SelectionOverlay overlay = _activeOverlay;
                        if (overlay != null) overlay.RequestOwnerCancel();
                    }
                }
                catch
                {
                    // Process teardown.
                }
            });
            watcher.IsBackground = true;
            watcher.Name = "DSH screenshot owner watcher";
            watcher.Start();
        }

        private static void RunOverlay(SelectionOverlay overlay)
        {
            _activeOverlay = overlay;
            OverlayReady.Set();
            try
            {
                Application.Run(overlay);
            }
            finally
            {
                _activeOverlay = null;
            }
        }

        private static void EnableDpiAwareness()
        {
            try
            {
                // PER_MONITOR_AWARE_V2 = -4; fall back for older Windows 10 builds.
                if (!Native.SetProcessDpiAwarenessContext(new IntPtr(-4)))
                {
                    Native.SetProcessDPIAware();
                }
            }
            catch
            {
                try { Native.SetProcessDPIAware(); } catch { }
            }
        }

        private static bool CaptureRegion()
        {
            Rectangle virtualScreen = SystemInformation.VirtualScreen;
            if (virtualScreen.Width <= 0 || virtualScreen.Height <= 0)
                throw new InvalidOperationException("No usable desktop display was found.");

            HideDshWindows();

            // Give DWM time to finish hiding or minimizing the client and
            // recompositing the remaining desktop before freezing it.
            Native.DwmFlush();
            Thread.Sleep(180);
            Native.DwmFlush();

            using (Bitmap frozen = new Bitmap(virtualScreen.Width, virtualScreen.Height, PixelFormat.Format32bppArgb))
            {
                using (Graphics g = Graphics.FromImage(frozen))
                {
                    g.CopyFromScreen(virtualScreen.Left, virtualScreen.Top, 0, 0, virtualScreen.Size, CopyPixelOperation.SourceCopy);
                }

                using (SelectionOverlay overlay = new SelectionOverlay(frozen, virtualScreen))
                {
                    RunOverlay(overlay);
                    if (!overlay.SelectionAccepted)
                    {
                        return false;
                    }

                    Rectangle selected = Rectangle.Intersect(overlay.SelectedScreenRect, virtualScreen);
                    if (selected.Width <= 0 || selected.Height <= 0) return false;

                    Rectangle source = new Rectangle(
                        selected.Left - virtualScreen.Left,
                        selected.Top - virtualScreen.Top,
                        selected.Width,
                        selected.Height);

                    using (Bitmap result = new Bitmap(selected.Width, selected.Height, PixelFormat.Format32bppArgb))
                    {
                        using (Graphics g = Graphics.FromImage(result))
                        {
                            g.CompositingMode = CompositingMode.SourceCopy;
                            g.InterpolationMode = InterpolationMode.NearestNeighbor;
                            g.PixelOffsetMode = PixelOffsetMode.Half;
                            g.DrawImage(frozen, new Rectangle(0, 0, selected.Width, selected.Height), source, GraphicsUnit.Pixel);
                        }
                        WritePng(result);
                    }
                }
                return true;
            }
        }

        private static void WritePng(Bitmap bitmap)
        {
            long pixels = (long)bitmap.Width * (long)bitmap.Height;
            if (pixels > MAX_PIXELS)
            {
                throw new InvalidOperationException(
                    "screenshot too large: " + pixels + " pixels exceeds the 64000000 pixel limit; select a smaller region");
            }

            // Encode in memory first so an oversized result is rejected while the
            // helper is still alive to restore the DSH window in its finally block.
            using (MemoryStream encoded = new MemoryStream())
            {
                bitmap.Save(encoded, ImageFormat.Png);
                if (encoded.Length > MAX_PNG_BYTES)
                {
                    throw new InvalidOperationException(
                        "screenshot too large: " + encoded.Length + " bytes exceeds the 50 MiB limit; select a smaller region");
                }
                using (Stream stdout = Console.OpenStandardOutput())
                {
                    encoded.Position = 0;
                    encoded.CopyTo(stdout);
                    stdout.Flush();
                }
            }
        }

        private static bool IsDshProcess(uint pid)
        {
            try
            {
                using (Process process = Process.GetProcessById((int)pid))
                {
                    string image = process.ProcessName + ".exe";
                    return String.Equals(image, _dshExecutable, StringComparison.OrdinalIgnoreCase);
                }
            }
            catch
            {
                return false;
            }
        }

        private static void HideDshWindows()
        {
            _foregroundBeforeHide = Native.GetForegroundWindow();
            List<IntPtr> targets = new List<IntPtr>();

            if (_browserClient)
            {
                // A web page cannot hide its own browser window. The request was
                // started from the foreground tab, so only that browser window is
                // hidden or minimized; other applications stay available.
                IntPtr foreground = _foregroundBeforeHide;
                if (foreground == IntPtr.Zero || !Native.IsWindow(foreground) ||
                    !Native.IsWindowVisible(foreground) || Native.IsIconic(foreground) ||
                    foreground == Native.GetShellWindow())
                {
                    throw new InvalidOperationException(
                        "could not identify the browser window to hide; keep the DSH page in the foreground and try again");
                }
                uint foregroundPid;
                Native.GetWindowThreadProcessId(foreground, out foregroundPid);
                if (foregroundPid == (uint)Process.GetCurrentProcess().Id ||
                    !LooksLikeBrowserWindow(foregroundPid))
                {
                    throw new InvalidOperationException(
                        "could not identify the browser window to hide; keep the DSH page in the foreground and try again");
                }
                targets.Add(foreground);
            }
            else
            {
                // Desktop mode: control every visible non-minimized top-level window
                // belonging to the DSH executable identified by --exe.
                IntPtr foreground = _foregroundBeforeHide;
                Native.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
                {
                    uint pid;
                    Native.GetWindowThreadProcessId(hWnd, out pid);
                    if (Native.IsWindowVisible(hWnd) && !Native.IsIconic(hWnd) && IsDshProcess(pid))
                    {
                        targets.Add(hWnd);
                    }
                    return true;
                }, IntPtr.Zero);
            }

            int hidden = 0;
            int minimized = 0;
            int failed = 0;
            for (int i = 0; i < targets.Count; i++)
            {
                WindowAction action = ClearWindow(targets[i]);
                if (action == WindowAction.Hidden) hidden++;
                else if (action == WindowAction.Minimized) minimized++;
                else failed++;

                Console.Error.WriteLine("WINDOW: hwnd=" + targets[i] + " action=" + action +
                    " visible=" + Native.IsWindowVisible(targets[i]) + " iconic=" + Native.IsIconic(targets[i]));

                if (action != WindowAction.None)
                {
                    ControlledWindow controlled = new ControlledWindow();
                    controlled.Handle = targets[i];
                    controlled.Action = action;
                    ControlledWindows.Add(controlled);
                }
            }

            Console.Error.WriteLine("WINDOW: targets=" + targets.Count + " hidden=" + hidden +
                " minimized=" + minimized + " failed=" + failed + " exe=" + _dshExecutable +
                " browser=" + _browserClient);

            if (failed > 0)
            {
                RestoreDshWindows();
                throw new InvalidOperationException("could not hide or minimize the DSH window");
            }
        }

        // First try a real hide. If the window refuses to hide, fall back to a
        // normal taskbar minimize (SW_MINIMIZE / ShowWindowAsync / CloseWindow),
        // accepting either state only after checking the actual window state.
        private static WindowAction ClearWindow(IntPtr hWnd)
        {
            Native.ShowWindow(hWnd, Native.SW_HIDE);
            if (WaitUntilCleared(hWnd, 140)) return WindowAction.Hidden;

            Native.ShowWindow(hWnd, Native.SW_MINIMIZE);
            if (WaitUntilCleared(hWnd, 220)) return WindowAction.Minimized;

            Native.ShowWindowAsync(hWnd, Native.SW_MINIMIZE);
            if (WaitUntilCleared(hWnd, 260)) return WindowAction.Minimized;

            Native.CloseWindow(hWnd);
            if (WaitUntilCleared(hWnd, 260)) return WindowAction.Minimized;

            return WindowAction.None;
        }

        private static bool WaitUntilCleared(IntPtr hWnd, int timeoutMs)
        {
            Stopwatch watch = Stopwatch.StartNew();
            do
            {
                if (!Native.IsWindow(hWnd)) return true;
                if (!Native.IsWindowVisible(hWnd) || Native.IsIconic(hWnd)) return true;
                Thread.Sleep(25);
            }
            while (watch.ElapsedMilliseconds < timeoutMs);
            return false;
        }

        private static bool LooksLikeBrowserWindow(uint pid)
        {
            string processName = "";
            try { processName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); }
            catch { }
            string[] browserNames = new string[]
            {
                "chrome", "msedge", "msedgewebview2", "firefox", "brave", "opera", "vivaldi",
                "chromium", "thorium", "arc", "yandex", "waterfox", "librewolf", "floorp",
                "whale", "360se", "360chrome", "qqbrowser", "sogouexplorer", "2345explorer", "iexplore"
            };
            for (int i = 0; i < browserNames.Length; i++)
            {
                if (processName == browserNames[i]) return true;
            }
            // Do not guess from a generic title: only a known browser process
            // is treated as the foreground Web client.
            return false;
        }

        private static int CountVisibleDshWindows()
        {
            int count = 0;
            Native.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                uint pid;
                Native.GetWindowThreadProcessId(hWnd, out pid);
                if (Native.IsWindowVisible(hWnd) && !Native.IsIconic(hWnd) && IsDshProcess(pid)) count++;
                return true;
            }, IntPtr.Zero);
            return count;
        }

        private static void RestoreDshWindows()
        {
            if (ControlledWindows.Count == 0) return;
            IntPtr first = IntPtr.Zero;
            for (int i = 0; i < ControlledWindows.Count; i++)
            {
                ControlledWindow controlled = ControlledWindows[i];
                IntPtr hWnd = controlled.Handle;
                if (!Native.IsWindow(hWnd)) continue;

                if (controlled.Action == WindowAction.Minimized)
                {
                    Native.ShowWindow(hWnd, Native.SW_RESTORE);
                }
                else
                {
                    // SW_SHOW preserves the original maximized/normal state.
                    Native.ShowWindow(hWnd, Native.SW_SHOW);
                }
                if (first == IntPtr.Zero) first = hWnd;
            }
            ControlledWindows.Clear();

            IntPtr target = IntPtr.Zero;
            if (Native.IsWindow(_foregroundBeforeHide) && Native.IsWindowVisible(_foregroundBeforeHide))
            {
                target = _foregroundBeforeHide;
            }
            if (target == IntPtr.Zero) target = first;
            if (target != IntPtr.Zero)
            {
                Native.SetForegroundWindow(target);
            }
        }
    }
}
