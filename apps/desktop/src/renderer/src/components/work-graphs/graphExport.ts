export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export async function exportCanvas(
  svg: SVGSVGElement,
  name: string,
  png: boolean
) {
  const layer = svg.querySelector("g")!;
  const { x, y, width, height } = layer.getBBox();
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelector("g")?.removeAttribute("transform");
  clone.setAttribute(
    "viewBox",
    [x - 28, y - 28, width + 56, height + 56].join(" ")
  );
  clone.setAttribute("width", String(width + 56));
  clone.setAttribute("height", String(height + 56));
  const source = svg.querySelectorAll("*");
  const nodes = clone.querySelectorAll<SVGElement>("*");
  nodes.forEach((node, i) => {
    const css = getComputedStyle(source[i]!);
    for (const prop of [
      "color",
      "fill",
      "stroke",
      "stroke-width",
      "font-size",
      "font-family",
      "font-weight",
      "paint-order",
      "text-anchor"
    ])
      node.style.setProperty(prop, css.getPropertyValue(prop));
  });
  const image = clone.querySelector("image");
  if (image) {
    const background = new Image();
    background.crossOrigin = "anonymous";
    background.src = image.href.baseVal;
    await background.decode();
    const bitmap = document.createElement("canvas");
    bitmap.width = background.naturalWidth;
    bitmap.height = background.naturalHeight;
    bitmap.getContext("2d")!.drawImage(background, 0, 0);
    image.href.baseVal = bitmap.toDataURL();
  }
  const data = new Blob([new XMLSerializer().serializeToString(clone)], {
    type: "image/svg+xml;charset=utf-8"
  });
  if (!png) {
    download(data, name + ".svg");
    return;
  }
  const url = URL.createObjectURL(data);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(2, 8192 / Math.max(img.width, img.height));
    canvas.width = img.width * scale;
    canvas.height = img.height * scale;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = getComputedStyle(svg).getPropertyValue("--surface-main");
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve)
    );
    if (!blob) throw new Error("PNG");
    download(blob, name + ".png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
