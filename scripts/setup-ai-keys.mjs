#!/usr/bin/env node
import { chmodSync, copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";

const envPath = resolve(process.argv[2] || ".env");
const examplePath = resolve(".env.example");

const KEYS = [
  ["GROQ_API_KEY", "Groq"],
  ["GEMINI_API_KEY", "Gemini / Google AI Studio"],
  ["NVIDIA_API_KEY", "NVIDIA NIM"],
  ["CLOUDFLARE_ACCOUNT_ID", "Cloudflare Account ID"],
  ["CLOUDFLARE_API_TOKEN", "Cloudflare API Token"],
  ["OPENROUTER_API_KEY", "OpenRouter"],
  ["SAMBANOVA_API_KEY", "SambaNova (pode exigir cartão; pule)"],
  ["COHERE_API_KEY", "Cohere"],
  ["OLLAMA_API_KEY", "Ollama (nuvem)"],
];

// Formatos conhecidos: pega key colada no campo errado, cortada ou repetida.
const FORMATS = {
  GROQ_API_KEY: [/^gsk_(?!.*gsk_)[A-Za-z0-9]{20,}$/, "começa com gsk_"],
  NVIDIA_API_KEY: [/^nvapi-(?!.*nvapi-)\S{20,}$/, "começa com nvapi-"],
  CLOUDFLARE_ACCOUNT_ID: [/^[a-f0-9]{32}$/i, "tem 32 letras/números e NÃO é o token"],
  OPENROUTER_API_KEY: [/^sk-or-(?!.*sk-or-)\S{20,}$/, "começa com sk-or-"],
};

if (!existsSync(envPath)) {
  if (!existsSync(examplePath)) {
    console.error("Não encontrei .env nem .env.example. Rode este comando na pasta do projeto.");
    process.exit(1);
  }
  copyFileSync(examplePath, envPath);
  console.log("Criei o arquivo .env a partir do .env.example.");
}

let content = readFileSync(envPath, "utf8");

function currentValue(name) {
  const match = content.match(new RegExp(`^${name}=(.*)$`, "m"));
  return match?.[1]?.trim() || "";
}

function setValue(name, value) {
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  content = pattern.test(content)
    ? content.replace(pattern, line)
    : `${content.replace(/\s*$/, "\n")}${line}\n`;
}

function askHidden(label, alreadyConfigured) {
  return new Promise(resolveAnswer => {
    const suffix = alreadyConfigured
      ? " (já configurada; Enter mantém, cole outra para trocar)"
      : " (Enter pula)";
    stdout.write(`${label}${suffix}: `);

    if (!stdin.isTTY) {
      if (!askHidden.readline) {
        askHidden.readline = createInterface({ input: stdin, terminal: false });
        askHidden.lines = askHidden.readline[Symbol.asyncIterator]();
      }
      askHidden.lines.next().then(({ value }) => resolveAnswer((value || "").trim()));
      return;
    }

    let value = "";
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();

    const onData = chunk => {
      for (const char of chunk) {
        if (char === "\u0003") {
          stdin.setRawMode(false);
          stdout.write("\nCancelado. Nenhuma alteração foi salva.\n");
          process.exit(130);
        }
        if (char === "\r" || char === "\n") {
          stdin.off("data", onData);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          resolveAnswer(value.trim());
          return;
        }
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
        } else if (char >= " ") {
          value += char;
        }
      }
    };
    stdin.on("data", onData);
  });
}

console.log("\nConfiguração das chaves de IA do Tribunal");
console.log("Cole cada chave e aperte Enter. Ela não aparece na tela, não vai para o Git e fica só neste .env.\n");

for (const [name, label] of KEYS) {
  const existing = currentValue(name);
  const [format, hint] = FORMATS[name] ?? [];
  if (existing && format && !format.test(existing)) {
    console.log(`  Atenção: a key salva em ${label} parece errada. O certo ${hint}.`);
  }
  let value = await askHidden(label, Boolean(existing));
  while (value && format && !format.test(value)) {
    console.log(`  Isso não parece ser ${label}: o certo ${hint}. Nada foi gravado neste campo.`);
    value = await askHidden(label, Boolean(existing));
  }
  if (value) setValue(name, value);
}

askHidden.readline?.close();
const tempPath = `${envPath}.tmp`;
writeFileSync(tempPath, content, { encoding: "utf8", mode: 0o600 });
renameSync(tempPath, envPath);
try {
  chmodSync(envPath, 0o600);
} catch {
  // Windows/Termux podem ignorar permissões POSIX.
}

console.log("\nPronto. Chaves configuradas neste aparelho:");
for (const [name, label] of KEYS) {
  console.log(`- ${label}: ${currentValue(name) ? "sim" : "não"}`);
}
console.log("\nAgora rode: bash iniciar.sh");
