// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.boot;

import java.io.*;
import java.net.*;
import java.util.*;
import org.objectweb.asm.*;

/**
 * Loads the robot code, the FTC SDK and android.jar on a desktop Java.
 *
 * The robot code itself is loaded as compiled. Only what can't exist on a computer is adjusted: android.jar's methods
 * (which are stubs that throw) do nothing instead, or run the version in org.solversscope.sim.shims; native libraries
 * aren't loaded; and FTC Dashboard's web server is switched off (its telemetry calls do nothing).
 */
public final class SimClassLoader extends URLClassLoader {
    private static final String SHIMS = "org/solversscope/sim/shims/";
    /** The SDK's own classes that have a shim. */
    private static final Set<String> SDK_SHIMS =
            new HashSet<>(Arrays.asList("com/qualcomm/robotcore/util/ClassUtil", "com/qualcomm/robotcore/util/RobotLog"));
    private static final String DASHBOARD = "com/acmerobotics/dashboard/FtcDashboard";
    private final Set<String> bootUrls = new HashSet<>();
    private final Map<String, Set<String>> shims = new HashMap<>();

    static {
        registerAsParallelCapable();
    }

    SimClassLoader() throws IOException {
        super(urls(), ClassLoader.getPlatformClassLoader());
        for (String path : Boot.list("BOOT")) bootUrls.add(new File(path).toURI().toURL().toString());
    }

    private static URL[] urls() throws IOException {
        List<URL> result = new ArrayList<>();
        for (String key : new String[] {"RT", "EXTRA", "CLASSES", "JAR", "BOOT"}) {
            for (String path : Boot.list(key)) result.add(new File(path).toURI().toURL());
        }
        return result.toArray(new URL[0]);
    }

    @Override
    protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
        if (name.startsWith("org.solversscope.sim.boot.") || name.startsWith("org.objectweb.asm.")) {
            return Boot.class.getClassLoader().loadClass(name);
        }
        synchronized (getClassLoadingLock(name)) {
            Class<?> c = findLoadedClass(name);
            if (c != null) return c;
            if (name.startsWith("java.") || name.startsWith("javax.") || name.startsWith("jdk.") || name.startsWith("sun.")
                    || name.startsWith("com.sun.") || name.startsWith("org.w3c.") || name.startsWith("org.xml.")) {
                try {
                    return getParent().loadClass(name);
                } catch (ClassNotFoundException e) {
                    // An Android-only javax class
                }
            }
            return findClass(name);
        }
    }

    @Override
    protected Class<?> findClass(String name) throws ClassNotFoundException {
        String path = name.replace('.', '/');
        URL url = findResource(path + ".class");
        if (url == null) {
            if (!name.contains(".R$")) throw new ClassNotFoundException(name);
            ClassWriter empty = new ClassWriter(0); // Android resource numbers: resource() hands them out
            empty.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC | Opcodes.ACC_FINAL, path, null, "java/lang/Object", null);
            byte[] bytes = empty.toByteArray();
            return defineClass(name, bytes, 0, bytes.length);
        }
        try {
            byte[] bytes = transform(path, read(url), fromBoot(url));
            int dot = name.lastIndexOf('.');
            if (dot > 0 && getDefinedPackage(name.substring(0, dot)) == null) {
                try {
                    definePackage(name.substring(0, dot), null, null, null, null, null, null, null);
                } catch (IllegalArgumentException e) {
                    // Another thread defined it first
                }
            }
            return defineClass(name, bytes, 0, bytes.length);
        } catch (IOException e) {
            throw new ClassNotFoundException(name, e);
        }
    }

    private boolean fromBoot(URL url) {
        String text = url.toString();
        for (String boot : bootUrls) if (text.startsWith("jar:" + boot)) return true;
        return false;
    }

    static byte[] read(URL url) throws IOException {
        URLConnection connection = url.openConnection();
        try (InputStream in = connection.getInputStream()) {
            return in.readAllBytes();
        }
    }

    /** The methods a shim class has ("name(descriptor)"), or an empty set. */
    private Set<String> shimMethods(String owner) {
        synchronized (shims) {
            return shims.computeIfAbsent(owner, o -> {
                Set<String> found = new HashSet<>();
                URL url = findResource(SHIMS + o.replace('/', '_') + ".class");
                if (url != null) {
                    try {
                        new ClassReader(read(url)).accept(new ClassVisitor(Opcodes.ASM9) {
                            @Override
                            public MethodVisitor visitMethod(int access, String name, String desc, String sig, String[] ex) {
                                if ((access & Opcodes.ACC_PUBLIC) != 0) found.add(name + desc);
                                return null;
                            }
                        }, ClassReader.SKIP_CODE);
                    } catch (IOException e) {
                        // No shim then
                    }
                }
                return found;
            });
        }
    }

    private static final List<String> resources = new ArrayList<>(Collections.singletonList(""));

    public static Integer resource(String name) {
        synchronized (resources) {
            int i = resources.indexOf(name);
            if (i < 0) {
                i = resources.size();
                resources.add(name);
            }
            return i;
        }
    }

    /** A text resource reads as its name. */
    public static String resourceName(int id) {
        synchronized (resources) {
            return id >= 0 && id < resources.size() ? resources.get(id) : "";
        }
    }

    private byte[] transform(String owner, byte[] bytes, boolean androidStub) {
        ClassReader reader = new ClassReader(bytes);
        ClassWriter writer = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        boolean dashboard = owner.equals(DASHBOARD);
        Set<String> shim = androidStub || SDK_SHIMS.contains(owner) ? shimMethods(owner) : Collections.emptySet();
        reader.accept(new ClassVisitor(Opcodes.ASM9, writer) {
            @Override
            public MethodVisitor visitMethod(int access, String name, String desc, String sig, String[] ex) {
                boolean hasCode = (access & (Opcodes.ACC_ABSTRACT | Opcodes.ACC_NATIVE)) == 0;
                boolean isStatic = (access & Opcodes.ACC_STATIC) != 0;
                if (dashboard && hasCode) {
                    if (name.equals("<clinit>")) return null;
                    if (!name.equals("<init>")) {
                        MethodVisitor out = super.visitMethod(access, name, desc, sig, ex);
                        if (desc.endsWith(")L" + DASHBOARD + ";")) {
                            callFake(out, "dashboard", DASHBOARD);
                        } else if (desc.endsWith("/Telemetry;")) {
                            callFake(out, "telemetry", "org/firstinspires/ftc/robotcore/external/Telemetry");
                        } else {
                            emptyBody(out, desc);
                        }
                        return null;
                    }
                }
                if (androidStub || !shim.isEmpty()) {
                    String shimDesc = isStatic ? desc : "(L" + owner + ";" + desc.substring(1);
                    if (shim.contains(name + shimDesc)) {
                        MethodVisitor out = super.visitMethod(access & ~Opcodes.ACC_NATIVE, name, desc, sig, ex);
                        out.visitCode();
                        int slot = 0;
                        if (!isStatic) out.visitVarInsn(Opcodes.ALOAD, slot++);
                        for (Type t : Type.getArgumentTypes(desc)) {
                            out.visitVarInsn(t.getOpcode(Opcodes.ILOAD), slot);
                            slot += t.getSize();
                        }
                        out.visitMethodInsn(Opcodes.INVOKESTATIC, SHIMS + owner.replace('/', '_'), name, shimDesc, false);
                        out.visitInsn(Type.getReturnType(desc).getOpcode(Opcodes.IRETURN));
                        out.visitMaxs(0, 0);
                        out.visitEnd();
                        return null;
                    }
                }
                if (androidStub) {
                    if ((access & Opcodes.ACC_NATIVE) != 0) {
                        emptyBody(super.visitMethod(access & ~Opcodes.ACC_NATIVE, name, desc, sig, ex), desc);
                        return null;
                    }
                    MethodVisitor out = super.visitMethod(access, name, desc, sig, ex);
                    // "throw new RuntimeException("Stub!")" becomes "return nothing"
                    return new MethodVisitor(Opcodes.ASM9, out) {
                        @Override
                        public void visitInsn(int opcode) {
                            if (opcode == Opcodes.ATHROW) {
                                super.visitInsn(Opcodes.POP);
                                returnDefault(mv, desc);
                            } else {
                                super.visitInsn(opcode);
                            }
                        }
                    };
                }
                MethodVisitor out = super.visitMethod(access, name, desc, sig, ex);
                return new MethodVisitor(Opcodes.ASM9, out) {
                    @Override
                    public void visitFieldInsn(int opcode, String o, String n, String d) {
                        // Android resource numbers (R.string.x): only the app's build has them
                        if (opcode == Opcodes.GETSTATIC && o.contains("/R$") && d.equals("I")) {
                            super.visitLdcInsn(resource(n));
                        } else if (opcode == Opcodes.GETSTATIC && o.contains("/R$") && d.equals("[I")) {
                            super.visitInsn(Opcodes.ICONST_0);
                            super.visitIntInsn(Opcodes.NEWARRAY, Opcodes.T_INT);
                        } else {
                            super.visitFieldInsn(opcode, o, n, d);
                        }
                    }

                    @Override
                    public void visitMethodInsn(int opcode, String o, String n, String d, boolean itf) {
                        if (opcode == Opcodes.INVOKESTATIC && o.equals("java/lang/System")
                                && (n.equals("loadLibrary") || n.equals("load"))) {
                            super.visitInsn(Opcodes.POP);
                        } else {
                            super.visitMethodInsn(opcode, o, n, d, itf);
                        }
                    }
                };
            }
        }, 0);
        return writer.toByteArray();
    }

    private static void callFake(MethodVisitor out, String method, String type) {
        out.visitCode();
        out.visitMethodInsn(Opcodes.INVOKESTATIC, "org/solversscope/sim/rt/Fakes", method, "()Ljava/lang/Object;", false);
        out.visitTypeInsn(Opcodes.CHECKCAST, type);
        out.visitInsn(Opcodes.ARETURN);
        out.visitMaxs(0, 0);
        out.visitEnd();
    }

    private static void emptyBody(MethodVisitor out, String desc) {
        out.visitCode();
        returnDefault(out, desc);
        out.visitMaxs(0, 0);
        out.visitEnd();
    }

    private static void returnDefault(MethodVisitor out, String desc) {
        switch (Type.getReturnType(desc).getSort()) {
            case Type.VOID: out.visitInsn(Opcodes.RETURN); break;
            case Type.LONG: out.visitInsn(Opcodes.LCONST_0); out.visitInsn(Opcodes.LRETURN); break;
            case Type.FLOAT: out.visitInsn(Opcodes.FCONST_0); out.visitInsn(Opcodes.FRETURN); break;
            case Type.DOUBLE: out.visitInsn(Opcodes.DCONST_0); out.visitInsn(Opcodes.DRETURN); break;
            case Type.ARRAY: case Type.OBJECT: out.visitInsn(Opcodes.ACONST_NULL); out.visitInsn(Opcodes.ARETURN); break;
            default: out.visitInsn(Opcodes.ICONST_0); out.visitInsn(Opcodes.IRETURN);
        }
    }
}
