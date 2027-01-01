// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.boot;

import java.io.*;
import java.lang.reflect.InvocationTargetException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/**
 * Starts the Drive Sim's Java side: runs the team's compiled robot code (unchanged) on this computer.
 *
 * Arguments: a text file with one "KEY value" per line. RT (the compiled runtime classes), CLASSES (the team's classes),
 * JAR (a library), EXTRA (the real org.json and asm), BOOT (android.jar, whose methods only throw), ASSETS, STORAGE (a
 * folder that plays the Robot Controller's SD card), CONFIG (the robot configuration XML), OPTIONS (a JSON file).
 */
public final class Boot {
    /** The real standard output: messages to SolversScope. System.out is given to the robot code's prints. */
    public static PrintStream link;
    public static InputStream input;
    public static final Map<String, List<String>> args = new HashMap<>();
    public static SimClassLoader loader;

    private Boot() {}

    public static String arg(String key) {
        List<String> values = args.get(key);
        return values == null || values.isEmpty() ? null : values.get(0);
    }

    public static List<String> list(String key) {
        return args.getOrDefault(key, Collections.emptyList());
    }

    public static void main(String[] argv) throws Throwable {
        link = new PrintStream(new FileOutputStream(FileDescriptor.out), false, "UTF-8");
        input = System.in;
        for (String line : Files.readAllLines(Paths.get(argv[0]), StandardCharsets.UTF_8)) {
            int space = line.indexOf(' ');
            if (space > 0) {
                args.computeIfAbsent(line.substring(0, space), k -> new ArrayList<>()).add(line.substring(space + 1));
            }
        }
        loader = new SimClassLoader();
        Thread.currentThread().setContextClassLoader(loader);
        try {
            loader.loadClass("org.solversscope.sim.rt.Runner").getMethod("main").invoke(null);
        } catch (InvocationTargetException e) {
            throw e.getCause();
        }
    }
}
