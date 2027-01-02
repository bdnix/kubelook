/** Hands bytes to the browser as a download. Components take it as a prop so tests can replace it. */
export type SaveFile = (name: string, bytes: Uint8Array) => void;

export const browserSaveFile: SaveFile = (name, bytes) => {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer]));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
};

/** Lets the browser download an address. Its download manager does it: the page may be hidden or closed meanwhile. */
export type StartDownload = (url: string, name: string) => void;

export const browserDownload: StartDownload = (url, name) => {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
};
