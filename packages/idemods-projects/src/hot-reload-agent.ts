import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Agente Java que corre dentro de Minecraft y sustituye las clases que el usuario
 * acaba de compilar (RF-10). Se conecta a IDEMods por la red local del propio PC;
 * el puerto y una clave de un solo uso llegan en un archivo, no en la línea de
 * comandos. Si algo falla, el agente se apaga sin afectar al juego.
 *
 * Protocolo (UTF-8, por líneas):
 *   agente → IDE   HELLO <clave>
 *   IDE → agente   RELOAD <n>, y n líneas "<clase>\t<archivo .class>"
 *   agente → IDE   OK <aplicadas> <no cargadas> | STRUCTURAL <detalle> | ERROR <detalle>
 *
 * Compatible con Java 8 para servir en cualquier versión de Minecraft.
 */
export const AGENT_SOURCE = `package idemods.agent;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.lang.instrument.ClassDefinition;
import java.lang.instrument.Instrumentation;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

public final class HotReloadAgent {
    public static void premain(final String configFile, final Instrumentation instrumentation) {
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    serve(configFile, instrumentation);
                } catch (Throwable ignored) {
                    // IDEMods se cerró o no está: el juego sigue con normalidad.
                }
            }
        }, "IDEMods hot reload");
        thread.setDaemon(true);
        thread.start();
    }

    private static void serve(String configFile, Instrumentation instrumentation) throws Exception {
        Properties config = new Properties();
        try (InputStream in = new FileInputStream(configFile)) {
            config.load(in);
        }
        int port = Integer.parseInt(config.getProperty("port"));
        try (Socket socket = new Socket(InetAddress.getByName("127.0.0.1"), port)) {
            BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            Writer out = new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8);
            send(out, "HELLO " + config.getProperty("token"));
            String line;
            while ((line = in.readLine()) != null) {
                if (!line.startsWith("RELOAD ")) {
                    continue;
                }
                int count = Integer.parseInt(line.substring(7).trim());
                Map<String, File> files = new HashMap<String, File>();
                for (int i = 0; i < count; i++) {
                    String[] parts = in.readLine().split("\\t", 2);
                    files.put(parts[0], new File(parts[1]));
                }
                send(out, reload(files, instrumentation));
            }
        }
    }

    private static String reload(Map<String, File> files, Instrumentation instrumentation) {
        try {
            List<ClassDefinition> definitions = new ArrayList<ClassDefinition>();
            Set<String> found = new HashSet<String>();
            for (Class<?> type : instrumentation.getAllLoadedClasses()) {
                File file = files.get(type.getName());
                if (file != null && instrumentation.isModifiableClass(type)) {
                    definitions.add(new ClassDefinition(type, Files.readAllBytes(file.toPath())));
                    found.add(type.getName());
                }
            }
            if (!definitions.isEmpty()) {
                instrumentation.redefineClasses(definitions.toArray(new ClassDefinition[0]));
            }
            return "OK " + found.size() + " " + (files.size() - found.size());
        } catch (UnsupportedOperationException e) {
            return "STRUCTURAL " + clean(e);
        } catch (Throwable e) {
            return "ERROR " + clean(e);
        }
    }

    private static String clean(Throwable e) {
        return String.valueOf(e).replaceAll("[\\\\r\\\\n]+", " ");
    }

    private static void send(Writer out, String message) throws Exception {
        out.write(message + "\\n");
        out.flush();
    }
}
`;

const MANIFEST = 'Premain-Class: idemods.agent.HotReloadAgent\nCan-Redefine-Classes: true\n';

/**
 * Compila el agente con el JDK de IDEMods la primera vez y reutiliza el .jar. El
 * nombre incluye un resumen del código, así que una versión nueva se recompila sola.
 */
export async function ensureAgentJar(dir: string, javaHome: string): Promise<string> {
    const id = crypto.createHash('sha256').update(AGENT_SOURCE + MANIFEST).digest('hex').slice(0, 12);
    const jar = path.join(dir, `hot-reload-${id}.jar`);
    if (await fsp.access(jar).then(() => true, () => false)) {
        return jar;
    }
    await fsp.mkdir(dir, { recursive: true });
    const work = await fsp.mkdtemp(path.join(dir, '.build-'));
    try {
        const source = path.join(work, 'HotReloadAgent.java');
        const manifest = path.join(work, 'manifest.txt');
        const classes = path.join(work, 'classes');
        const built = path.join(work, 'agent.jar');
        await fsp.writeFile(source, AGENT_SOURCE);
        await fsp.writeFile(manifest, MANIFEST);
        const tool = (name: string): string => path.join(javaHome, 'bin', process.platform === 'win32' ? `${name}.exe` : name);
        await run(tool('javac'), ['--release', '8', '-Xlint:-options', '-encoding', 'UTF-8', '-d', classes, source], { windowsHide: true });
        await run(tool('jar'), ['cfm', built, manifest, '-C', classes, '.'], { windowsHide: true });
        await fsp.rename(built, jar).catch(async error => {
            // Otra ventana pudo crearlo a la vez.
            await fsp.access(jar).catch(() => { throw error; });
        });
        return jar;
    } finally {
        await fsp.rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
}
