import { createHash } from "node:crypto";
import { once } from "node:events";
import { lstatSync, unlinkSync } from "node:fs";
import type { Server } from "node:http";
import { networkInterfaces } from "node:os";
import { connect, createServer } from "node:net";

// Keep control traffic off the browser-facing port. A relative Unix socket
// path also works in checkouts whose absolute path exceeds sockaddr_un.
const pipe = process.platform === "win32"
  ? `\\\\.\\pipe\\specslate-${createHash("sha256").update(process.cwd()).digest("hex")}`
  : ".specslate/writer.lock.sock";

export async function listenForCommands(server: Server) {
  // Only the holder of the checkout's writer lock may remove a stale socket.
  if (process.platform !== "win32" && lstatSync(pipe, { throwIfNoEntry: false })?.isSocket()) unlinkSync(pipe);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server port.");
  const url = `http://127.0.0.1:${address.port}`;
  const control = createServer(socket => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    socket.once("data", request => {
      if (request.toString() === "?") return socket.end(url);
      if (request.toString() !== "X") return socket.destroy();
      control.close();
      server.close(() => {
        socket.end("Stopped", () => process.exit(0));
      });
      // Worksheet event streams can otherwise keep the server open forever.
      server.closeAllConnections();
    });
  });
  control.listen(pipe);
  await once(control, "listening");
  const lines = [`Specslate on ${url}`];
  if (address.address === "0.0.0.0") {
    lines.push(`Listening on 0.0.0.0:${address.port}`);
    for (const iface of Object.values(networkInterfaces()).flat()) {
      if (iface?.family === "IPv4" && !iface.internal) lines.push(`Network: http://${iface.address}:${address.port}`);
    }
  }
  return lines.join("\n");
}

export async function runCommand(command: "status" | "down") {
  const socket = connect(pipe);
  socket.setTimeout(5000, () => socket.destroy(new Error("Specslate did not respond.")));
  try {
    await once(socket, "connect");
    socket.write(command === "status" ? "?" : "X");
    let reply = "";
    for await (const chunk of socket) reply += chunk;
    if (!reply) throw new Error("Specslate closed the connection without replying.");
    console.log(reply);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ECONNREFUSED") throw error;
    console.log("Specslate is not running in this checkout.");
    if (command === "status") process.exitCode = 1;
  }
}
