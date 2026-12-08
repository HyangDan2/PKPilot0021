import { spawn } from 'node:child_process';
export function decodeAudio(file: string, seconds = 20): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_PATH ?? '/workspace/.tools/ffmpeg/ffmpeg', ['-v','error','-i',file,'-t',String(seconds),'-ac','1','-ar','48000','-f','f32le','-'], { stdio: ['ignore','pipe','pipe'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('close', (code) => { if (code !== 0) return reject(new Error('decode')); const b = Buffer.concat(chunks); const a = new Float32Array(b.length/4); for (let i=0;i<a.length;i++) a[i]=b.readFloatLE(i*4); resolve(a); });
  });
}
