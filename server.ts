import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const port = Number(process.env.PORT || 3000);
const distDir = path.resolve("dist");

http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  const candidate = path.join(distDir, urlPath === "/" ? "index.html" : urlPath);
  const filePath = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    ? candidate
    : path.join(distDir, "index.html");
  if (!fs.existsSync(filePath)) { res.writeHead(404); res.end("Not Found"); return; }
  res.writeHead(200);
  fs.createReadStream(filePath).pipe(res);
}).listen(port, () => console.log(`ZivkoShop server listening on ${port}`));
