/**
 * 文件读写与平台适配（唯一平台判断处）。
 * 原生：Filesystem 写 Cache + Share 面板；Web：Blob + a[download]。
 */
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

/** 是否运行在 Capacitor 原生容器 */
export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Blob → base64（不带 data: 前缀） */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件内容失败'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function triggerWebDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // 延迟释放，避免部分浏览器下载中断
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * 保存文件到设备：
 * - Web：触发浏览器下载
 * - Android：写入 Cache 目录后调起系统分享面板，便于保存到「下载/文件」
 */
export async function saveBlobToDevice(
  filename: string,
  blobOrText: Blob | string,
  mime = 'application/octet-stream',
): Promise<void> {
  const blob =
    typeof blobOrText === 'string' ? new Blob([blobOrText], { type: mime }) : blobOrText;
  if (!isNative()) {
    triggerWebDownload(filename, blob);
    return;
  }
  const base64 = await blobToBase64(blob);
  const path = filename.replace(/[\\/:*?"<>|]+/g, '_');
  const res = await Filesystem.writeFile({
    path,
    data: base64,
    directory: Directory.Cache,
    recursive: true,
  });
  try {
    await Share.share({
      title: filename,
      text: filename,
      url: res.uri,
      dialogTitle: '保存或分享文件',
    });
  } catch {
    // 用户取消分享时忽略
  }
}

export interface PickedFile {
  name: string;
  size: number;
  mime: string;
  file: File;
  text: () => Promise<string>;
  buffer: () => Promise<ArrayBuffer>;
}

/** 读取 File 文本（优先 file.text()，兜底 FileReader） */
export function readTextFile(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.readAsText(file);
  });
}

/** 读取 File ArrayBuffer（优先 file.arrayBuffer()，兜底 FileReader） */
export function readArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });
}

/**
 * 弹出系统文件选择器（accept 如 '.xlsx,.xls,.csv,.json'）。
 * 用户取消返回 null（不抛异常）。
 */
export function pickFile(accept: string): Promise<PickedFile | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.top = '-9999px';
    input.style.opacity = '0';
    let settled = false;
    const cleanup = (): void => {
      try {
        input.remove();
      } catch {
        // ignore
      }
    };
    const finish = (result: PickedFile | null): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    input.addEventListener('change', () => {
      const f = input.files && input.files[0] ? input.files[0] : null;
      if (!f) {
        finish(null);
        return;
      }
      finish({
        name: f.name,
        size: f.size,
        mime: f.type || '',
        file: f,
        text: () => readTextFile(f),
        buffer: () => readArrayBuffer(f),
      });
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    try {
      input.click();
    } catch {
      finish(null);
    }
  });
}
