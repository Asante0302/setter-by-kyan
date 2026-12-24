// Fait répondre l'agent par Claude Code (« claude -p »), avec l'abonnement de la personne et sans clé.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FORM = '\n\nRéponds seulement par un objet JSON : {"action": "repondre|fixer|refus|stop|sans_appel|ecarter|passer", "message": "", "proposes": [], "creneau": "", "fichier": "", "raison": ""}';
export function askClaude({ system, user }) {
  return new Promise((ok, ko) => {
    const dir = mkdtempSync(join(tmpdir(), 'setter-claude-')), file = join(dir, 'consigne.md'); writeFileSync(file, system + FORM);
    // Aucun outil, aucun réglage, aucune mémoire : seulement la consigne de l'agent. Le texte passe par un fichier et par l'entrée, jamais par la ligne de commande.
    const p = spawn(process.env.CLAUDE_CODE_EXECPATH || 'claude', ['-p', '--model', 'sonnet', '--effort', 'low', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt-file', file], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120000, windowsHide: true });
    let o = '', e = ''; const end = (f, x) => { rmSync(dir, { recursive: true, force: true }); f(x); };
    p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { e += d; }); p.stdin.on('error', () => {});
    p.on('error', () => end(ko, new Error("Claude Code n'est pas trouvé sur cet ordinateur.")));
    p.on('close', () => { try { end(ok, JSON.parse(o.slice(o.indexOf('{'), o.lastIndexOf('}') + 1))); } catch { end(ko, new Error(`Claude Code n'a pas répondu comme prévu : ${`${o} ${e}`.trim().slice(0, 300)}`)); } });
    p.stdin.end(user);
  });
}
