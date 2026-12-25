/** Convierte resources/icon.svg en resources/icon.png. Uso: npm run icon -w idemods-electron */
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

const resources = path.resolve(import.meta.dirname, '..', 'resources');
const SIZE = 512;

app.commandLine.appendSwitch('force-device-scale-factor', '1');
// Sin `await` en el nivel superior: Electron no está listo hasta que termina de cargar este archivo.
app.whenReady().then(async () => {
    const window = new BrowserWindow({ width: SIZE, height: SIZE, useContentSize: true, show: false, frame: false });
    const svg = await fs.readFile(path.join(resources, 'icon.svg'), 'utf8');
    await window.loadURL('data:text/html,<body></body>');
    const url = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = ${SIZE};
            canvas.getContext('2d').drawImage(image, 0, 0, ${SIZE}, ${SIZE});
            resolve(canvas.toDataURL('image/png'));
        };
        image.onerror = reject;
        image.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(svg)});
    })`);
    await fs.writeFile(path.join(resources, 'icon.png'), Buffer.from(url.split(',')[1], 'base64'));
    app.quit();
}).catch(error => {
    console.error(error);
    app.exit(1);
});
