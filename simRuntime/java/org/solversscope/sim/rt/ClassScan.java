// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.stream.*;
import java.util.zip.*;
import org.objectweb.asm.*;
import org.solversscope.sim.boot.Boot;

/** Finds the annotated classes the Robot Controller app looks for when it starts: OpModes and hardware device types. */
final class ClassScan {
    static final class OpModeEntry {
        String className, name = "", group = "";
        boolean auto;
    }

    static final List<OpModeEntry> opModes = new ArrayList<>();
    static final List<String> deviceTypes = new ArrayList<>();
    private static final String[] SKIP = {"kotlin", "androidx", "appcompat", "opencv", "r8-", "zxing", "jackson", "ejml", "nanohttpd",
            "threeten", "fragment", "lifecycle", "gson", "jsr305", "annotation"};

    private ClassScan() {}

    static void run() throws IOException {
        for (String folder : Boot.list("CLASSES")) {
            Path root = Paths.get(folder);
            if (!Files.isDirectory(root)) continue;
            try (Stream<Path> files = Files.walk(root)) {
                for (Path f : files.filter(p -> p.toString().endsWith(".class")).collect(Collectors.toList())) look(Files.readAllBytes(f));
            }
        }
        for (String jar : Boot.list("JAR")) {
            String file = new File(jar).getName();
            if (Arrays.stream(SKIP).anyMatch(file::startsWith) || !new File(jar).exists()) continue;
            try (ZipFile zip = new ZipFile(jar)) {
                for (ZipEntry e : Collections.list(zip.entries())) {
                    if (e.getName().endsWith(".class")) {
                        try (InputStream in = zip.getInputStream(e)) {
                            look(in.readAllBytes());
                        }
                    }
                }
            }
        }
        opModes.sort(Comparator.comparing(o -> o.name));
    }

    private static void look(byte[] bytes) {
        ClassReader reader = new ClassReader(bytes);
        OpModeEntry entry = new OpModeEntry();
        boolean[] is = new boolean[3]; // OpMode, disabled, device type
        reader.accept(new ClassVisitor(Opcodes.ASM9) {
            @Override
            public AnnotationVisitor visitAnnotation(String desc, boolean visible) {
                if (desc.endsWith("/eventloop/opmode/Disabled;")) is[1] = true;
                if (desc.contains("/hardware/configuration/")) is[2] = true;
                boolean auto = desc.endsWith("/eventloop/opmode/Autonomous;");
                if (!auto && !desc.endsWith("/eventloop/opmode/TeleOp;")) return null;
                is[0] = true;
                entry.auto = auto;
                return new AnnotationVisitor(Opcodes.ASM9) {
                    @Override
                    public void visit(String key, Object value) {
                        if (key.equals("name")) entry.name = value.toString();
                        if (key.equals("group")) entry.group = value.toString();
                    }
                };
            }
        }, ClassReader.SKIP_CODE | ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
        String name = reader.getClassName().replace('/', '.');
        if (is[2]) deviceTypes.add(name);
        if (is[0] && !is[1]) {
            entry.className = name;
            if (entry.name.isEmpty()) entry.name = name.substring(Math.max(name.lastIndexOf('.'), name.lastIndexOf('$')) + 1);
            opModes.add(entry);
        }
    }
}
