// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import android.app.Application;
import android.content.Context;
import com.qualcomm.hardware.*;
import com.qualcomm.hardware.lynx.*;
import com.qualcomm.robotcore.eventloop.opmode.*;
import com.qualcomm.robotcore.hardware.*;
import com.qualcomm.robotcore.hardware.configuration.*;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.I2cDeviceConfigurationType;
import com.qualcomm.robotcore.robocol.TelemetryMessage;
import com.qualcomm.robotcore.util.*;
import java.io.*;
import java.lang.reflect.*;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;
import org.json.*;
import org.solversscope.sim.boot.Boot;

/** The Robot Controller app's job: read the robot configuration, build the hardware map, run OpModes. */
public final class Runner implements SimOpModeHost.Listener {
    private static final BlockingQueue<Runnable> work = new LinkedBlockingQueue<>();
    private final JSONObject options;
    private final HubEmulator hubs = new HubEmulator(SerialNumber.createEmbedded());
    private final Application app;
    private final OpModeManagerImpl manager;
    private final SimOpModeHost host;

    public static void main() throws Throwable {
        System.setOut(Link.printStream(4));
        System.setErr(Link.printStream(5));
        Runner runner;
        try {
            runner = new Runner();
        } catch (Throwable e) {
            fail("The robot code couldn't be loaded", e);
            return;
        }
        Thread reader = new Thread(runner::read, "link");
        reader.setDaemon(true);
        reader.start();
        runner.start();
    }

    private static void fail(String what, Throwable e) {
        Throwable cause = e instanceof InvocationTargetException && e.getCause() != null ? e.getCause() : e;
        Link.send(new JSONObject().put("t", "fatal").put("s", what + ": " + cause).put("stack", trace(cause)));
        Link.flushLog();
        System.exit(2);
    }

    static String trace(Throwable e) {
        StringWriter text = new StringWriter();
        e.printStackTrace(new PrintWriter(text));
        return text.toString();
    }

    private Runner() throws Exception {
        String optionsFile = Boot.arg("OPTIONS");
        options = optionsFile == null ? new JSONObject() : new JSONObject(new String(Files.readAllBytes(Paths.get(optionsFile)), StandardCharsets.UTF_8));
        HubEmulator.parentMs = options.optDouble("hubMs", HubEmulator.parentMs);
        Fakes.describeDevice();
        app = new Application();
        AppUtil.onApplicationStart(app);
        ClassScan.run();
        ConfigurationTypeManager types = ConfigurationTypeManager.getInstance();
        types.filterAllClassesStart();
        for (String name : ClassScan.deviceTypes) {
            try {
                types.filterClass(Class.forName(name, false, Boot.loader));
            } catch (Throwable e) {
                Link.log(3, "Drive Sim", "Skipped device type " + name + ": " + e);
            }
        }
        types.filterAllClassesComplete();
        manager = Fakes.allocate(OpModeManagerImpl.class);
        set(OpModeManagerImpl.class, manager, "context", app);
        set(OpModeManagerImpl.class, manager, "listeners", new WeakReferenceSet<OpModeManagerNotifier.Notifications>());
        SimOpModeHost.register(manager);
        host = new SimOpModeHost(manager, this);
    }

    private static void set(Class<?> type, Object target, String field, Object value) throws ReflectiveOperationException {
        Field f = type.getDeclaredField(field);
        f.setAccessible(true);
        f.set(target, value);
    }

    private static Method method(Class<?> type, String name) throws NoSuchMethodException {
        for (Method m : type.getDeclaredMethods()) {
            if (m.getName().equals(name)) {
                m.setAccessible(true);
                return m;
            }
        }
        throw new NoSuchMethodException(type.getSimpleName() + "." + name + " (is this FTC SDK version supported?)");
    }

    /** The SDK's own HardwareFactory builds the map from the configuration file; only the USB scan is skipped. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    private HardwareMap buildHardware() throws Exception {
        JSONArray order = options.optJSONArray("hubs");
        for (int i = 0; order != null && i < order.length(); i++) hubs.add(order.getInt(i));
        HardwareMap map = new HardwareMap(app, manager);
        HardwareDeviceManager devices = Fakes.allocate(HardwareDeviceManager.class);
        set(HardwareDeviceManager.class, devices, "context", app);
        HardwareFactory factory = new HardwareFactory(app);
        List<ControllerConfiguration> controllers = new ReadXMLFileHandler(devices).parse(Xml.parser(new File(Boot.arg("CONFIG"))));
        for (ControllerConfiguration controller : controllers) {
            if (controller instanceof LynxUsbDeviceConfiguration) {
                LynxUsbDeviceConfiguration usb = (LynxUsbDeviceConfiguration) controller;
                Map<Integer, LynxModule> connected = new HashMap<>();
                for (Object o : usb.getModules()) {
                    ControllerConfiguration module = (ControllerConfiguration) o;
                    int address = module.getPort();
                    HubEmulator.Hub hub = hubs.add(address);
                    LynxModule lynx = new LynxModule(hubs.device, address, address == usb.getParentModuleAddress(), true);
                    hubs.modules.put(address, lynx);
                    connected.put(address, lynx);
                    if (module instanceof LynxModuleConfiguration) plugIn(hub, (LynxModuleConfiguration) module);
                }
                for (LynxModule module : connected.values()) module.pingAndQueryKnownInterfacesAndEtc();
                method(HardwareFactory.class, "mapLynxModuleComponents").invoke(factory, map, devices, usb, hubs.device, connected);
                for (Object o : usb.getModules()) {
                    ControllerConfiguration module = (ControllerConfiguration) o;
                    LynxModule lynx = connected.get(module.getPort());
                    map.put(lynx.getModuleSerialNumber(), module.getName(), lynx);
                }
                map.put(usb.getSerialNumber(), usb.getName(), hubs.device);
            } else if (controller.getClass().getSimpleName().equals("EthernetOverUsbConfiguration")) {
                controller.getClass().getMethod("setIpAddress", InetAddress.class)
                        .invoke(controller, InetAddress.getByAddress(new byte[] {127, 0, 0, 1}));
                LimelightServer.start();
                method(HardwareFactory.class, "mapEthernetOverUsb").invoke(factory, map, devices, controller);
            } else {
                Link.log(5, "Drive Sim", "\"" + controller.getName() + "\" (" + controller.getConfigurationType().getName()
                        + ") isn't simulated, so the robot code won't find it. Webcams need a real camera.");
            }
        }
        return map;
    }

    private void plugIn(HubEmulator.Hub hub, LynxModuleConfiguration module) {
        for (LynxI2cDeviceConfiguration d : module.getI2cDevices()) {
            if (!d.isEnabled()) continue;
            String tag = d.getConfigurationType().getXmlTag();
            I2cChip chip = Chips.create(tag, d.getName(), options);
            if (chip == null) {
                Link.log(5, "Drive Sim", "\"" + d.getName() + "\" (" + tag + ") isn't simulated: it acts unplugged.");
                continue;
            }
            if (chip instanceof Chips.Bno055) d.setConfigurationType(I2cDeviceConfigurationType.getLynxEmbeddedBNO055ImuType());
            hub.chips.computeIfAbsent(d.getI2cChannel().channel, k -> new HashMap<>()).put(Chips.address(chip), chip);
        }
    }

    private void start() {
        try {
            // Device drivers read sensors as they start
            Link.send(new JSONObject().put("t", "hello"));
            for (int i = 0; i < 500 && !Sensors.ready(); i++) Thread.sleep(10);
            HardwareMap map = buildHardware();
            host.setHardwareMap(map);
            JSONArray ops = new JSONArray();
            for (ClassScan.OpModeEntry o : ClassScan.opModes) {
                ops.put(new JSONObject().put("name", o.name).put("group", o.group).put("auto", o.auto).put("cls", o.className));
            }
            Link.send(new JSONObject().put("t", "ready").put("ops", ops).put("devices", new JSONArray(map.getAllNames(HardwareDevice.class))));
        } catch (Throwable e) {
            fail("The robot configuration couldn't be set up", e);
            return;
        }
        long next = System.nanoTime();
        while (true) {
            try {
                Runnable r = work.poll(Math.max(0, next - System.nanoTime()), TimeUnit.NANOSECONDS);
                if (r != null) r.run();
                if (System.nanoTime() >= next) {
                    next = System.nanoTime() + 5_000_000L; // The app's event loop runs every 5 ms at most
                    host.loop();
                }
            } catch (InterruptedException e) {
                return;
            } catch (Throwable e) {
                host.stop(e);
            }
        }
    }

    /** Messages from SolversScope. */
    private void read() {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(Boot.input, StandardCharsets.UTF_8))) {
            for (String line; (line = in.readLine()) != null; ) {
                try {
                    JSONObject m = new JSONObject(line);
                    switch (m.getString("t")) {
                        case "s": Sensors.receive(m); break;
                        case "pad": host.gamepads(gamepad(m.optJSONArray("a"), 1), gamepad(m.optJSONArray("b"), 2)); break;
                        case "ll": LimelightServer.results = m.getString("r"); break;
                        case "init": work.add(() -> init(m.getString("cls"), m.getString("name"))); break;
                        case "start": work.add(host::start); break;
                        case "stop": work.add(() -> host.stop(null)); break;
                        default: break;
                    }
                } catch (JSONException e) {
                    Link.log(5, "Drive Sim", "Bad message: " + e.getMessage());
                }
            }
        } catch (IOException e) {
            // SolversScope closed
        }
        Link.flushLog();
        Runtime.getRuntime().halt(0);
    }

    private void init(String className, String name) {
        try {
            OpMode opMode = (OpMode) Class.forName(className, true, Boot.loader).getDeclaredConstructor().newInstance();
            host.init(opMode, name);
        } catch (Throwable e) {
            state("stopped", name, e instanceof InvocationTargetException || e instanceof ExceptionInInitializerError ? e.getCause() : e);
        }
    }

    /** Buttons and axes in the browser's standard gamepad order: [axes x4, buttons 0..17 as numbers, type]. */
    private static Gamepad gamepad(JSONArray a, int user) {
        Gamepad g = new Gamepad();
        if (a == null) return g;
        double[] v = new double[24];
        for (int i = 0; i < Math.min(a.length(), v.length); i++) v[i] = a.optDouble(i, 0);
        boolean ps = v[22] == 1;
        g.type = ps ? Gamepad.Type.SONY_PS4 : Gamepad.Type.XBOX_360;
        g.id = user;
        g.setUser(user == 1 ? org.firstinspires.ftc.robotcore.internal.ui.GamepadUser.ONE : org.firstinspires.ftc.robotcore.internal.ui.GamepadUser.TWO);
        g.left_stick_x = (float) v[0];
        g.left_stick_y = (float) v[1];
        g.right_stick_x = (float) v[2];
        g.right_stick_y = (float) v[3];
        g.a = v[4] > 0.5;
        g.b = v[5] > 0.5;
        g.x = v[6] > 0.5;
        g.y = v[7] > 0.5;
        g.left_bumper = v[8] > 0.5;
        g.right_bumper = v[9] > 0.5;
        g.left_trigger = (float) v[10];
        g.right_trigger = (float) v[11];
        g.back = v[12] > 0.5;
        g.start = v[13] > 0.5;
        g.left_stick_button = v[14] > 0.5;
        g.right_stick_button = v[15] > 0.5;
        g.dpad_up = v[16] > 0.5;
        g.dpad_down = v[17] > 0.5;
        g.dpad_left = v[18] > 0.5;
        g.dpad_right = v[19] > 0.5;
        g.guide = v[20] > 0.5;
        g.touchpad = v[21] > 0.5;
        // Packing and unpacking it, as the Driver Station link does, fills in the PlayStation names and trigger buttons
        Gamepad received = new Gamepad();
        try {
            received.fromByteArray(g.toByteArray());
        } catch (Exception e) {
            return g;
        }
        return received;
    }

    @Override
    public void state(String state, String name, Throwable error) {
        JSONObject m = new JSONObject().put("t", "state").put("s", state).put("name", name);
        if (error != null) m.put("err", String.valueOf(error)).put("stack", trace(error));
        Link.send(m);
        Link.flushLog();
    }

    @Override
    public void telemetry(TelemetryMessage message) {
        JSONArray lines = new JSONArray();
        for (Map.Entry<String, String> e : new TreeMap<>(message.getDataStrings()).entrySet()) lines.put(e.getValue());
        Link.send(new JSONObject().put("t", "tel").put("lines", lines));
    }

    @Override
    public void stuck(String name) {
        Link.send(new JSONObject().put("t", "fatal").put("s", "\"" + name + "\" didn't stop when it was told to. On the robot this restarts the "
                + "Robot Controller app. Check for a loop that doesn't test opModeIsActive()."));
        Link.flushLog();
        Runtime.getRuntime().halt(3);
    }
}
