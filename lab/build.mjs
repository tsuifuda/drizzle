import { build } from "esbuild";
import { copyFile,mkdir } from "node:fs/promises";
const profile=process.argv[2];
if(!["existing","fresh"].includes(profile))throw Error("Choose existing or fresh");
const asset=new URL(profile+"/.assets/",import.meta.url);
await mkdir(asset,{recursive:true});
await copyFile(new URL("lab.css",import.meta.url),new URL("lab.css",asset));
await build({entryPoints:[new URL("app.mjs",import.meta.url).pathname],outfile:new URL("app.js",asset).pathname,
  bundle:true,format:"esm",platform:"browser",target:"es2022"});
