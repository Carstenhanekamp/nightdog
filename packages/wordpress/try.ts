// Tries the plugin on a real WordPress in Docker, with made-up accounts, and removes it all again. Run it after every change to
// nightdog.php: `node packages/wordpress/try.ts`. The unit tests cannot run PHP. `--keep` leaves it at http://localhost:8099.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pluginZip } from "./src/index.ts";

const N = "nightdog-wp-try";
const KEY = createHash("sha256").update(N).digest("hex"); // only for this throwaway site
const env = ["-e", `WORDPRESS_DB_HOST=${N}-db`, "-e", "WORDPRESS_DB_USER=wp", "-e", "WORDPRESS_DB_PASSWORD=wp", "-e", "WORDPRESS_DB_NAME=wp"];
const docker = (args: string[], input?: string) => execFileSync("docker", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] }).trim();
const quiet = (args: string[]) => { try { docker(args); } catch {} };
const dir = mkdtempSync(join(tmpdir(), "nightdog-wp-"));
const wp = (...args: string[]) => docker(["exec", `${N}-cli`, "wp", ...args]);
const php = (code: string) => wp("eval", code);
const sql = (text: string) => docker(["exec", `${N}-db`, "mariadb", "-uwp", "-pwp", "wp", "-N", "-e", text]);
const down = () => {
  quiet(["rm", "-f", `${N}-web`, `${N}-cli`, `${N}-db`]);
  quiet(["volume", "rm", `${N}-files`]);
  quiet(["network", "rm", N]);
};
const https = { "x-forwarded-proto": "https" }; // what a proxy in front of the site says
const ask = async (headers: Record<string, string> = { ...https, "x-nightdog-key": KEY }, init: RequestInit = {}) => {
  const r = await fetch(`http://localhost:8099/?rest_route=/nightdog/v1/access&_=${Math.random()}`, { ...init, headers: { ...headers, connection: "close" } }); // Apache closes a quiet connection
  const text = await r.text();
  return { status: r.status, headers: r.headers, text, json: text.startsWith("{") ? JSON.parse(text) : undefined };
};
const read = async () => {
  const r = await ask();
  assert.equal(r.status, 200, r.text.slice(0, 500));
  return r.json;
};

try {
  down();
  docker(["network", "create", N]);
  docker(["run", "-d", "--name", `${N}-db`, "--network", N, "-e", "MARIADB_DATABASE=wp", "-e", "MARIADB_USER=wp", "-e", "MARIADB_PASSWORD=wp", "-e", "MARIADB_RANDOM_ROOT_PASSWORD=1", "mariadb:11.8.6"]);
  docker(["run", "-d", "--name", `${N}-web`, "--network", N, "-p", "127.0.0.1:8099:80", "-v", `${N}-files:/var/www/html`, ...env, "-e", "WORDPRESS_DEBUG=1", "wordpress:php8.3-apache"]);
  docker(["run", "-d", "--name", `${N}-cli`, "--user", "33:33", "--network", N, "-v", `${N}-files:/var/www/html`, "-v", `${dir}:/zip:ro`, ...env, "wordpress:cli-php8.3", "sleep", "3600"]);
  for (let i = 0; ; i++) {
    try {
      sql("select 1");
      if ((await fetch("http://localhost:8099/wp-admin/install.php")).ok) break;
    } catch (e) {
      if (i > 200) throw e;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  wp("core", "install", "--url=http://localhost:8099", "--title=Try", "--admin_user=owner", "--admin_password=only-for-this-try", "--admin_email=Owner@Example.com", "--skip-email");
  console.log(`WordPress ${wp("core", "version")}`);

  assert.equal((await ask()).json.code, "rest_no_route", "without the plugin");
  writeFileSync(join(dir, "nightdog.zip"), pluginZip("localhost", KEY));
  wp("plugin", "install", "/zip/nightdog.zip", "--activate");

  // Who may read.
  const refused = [await ask(https), await ask({ ...https, "x-nightdog-key": "wrong" }), await ask({ "x-nightdog-key": KEY })];
  for (const r of refused) assert.deepEqual([r.status, r.text], [401, refused[0].text]);
  assert.equal((await ask(undefined, { method: "POST" })).json.code, "rest_no_route");
  sql("update wp_options set option_value='http://127.0.0.1:8099' where option_name='home'");
  assert.equal((await ask()).status, 401, "a copy of the site at another address");
  sql("update wp_options set option_value='http://localhost:8099' where option_name='home'");
  assert(!(await (await fetch("http://localhost:8099/?rest_route=/")).text()).includes("/nightdog/v1/access"), "not in the public list of addresses");

  // What it reads.
  const before = sql("select count(*), sum(crc32(option_value)) from wp_options where option_name not like '%transient%' and option_name not in ('cron')");
  const first = await ask();
  assert.match(first.headers.get("cache-control")!, /no-store/);
  const [owner] = first.json.accounts;
  assert.equal(first.json.accounts.length, 1);
  assert.deepEqual([owner.can, owner.domain, owner.hidden, owner.keys, owner.signIns], [["administrator"], "example.com", false, [], []]);
  assert.equal(owner.address, createHmac("sha256", KEY).update("owner@example.com").digest("hex"));
  assert(first.json.rights[owner.sets[0]].includes("manage_options") && Math.abs(first.json.time - Date.now() / 1000) < 60);
  assert(!/owner@|Owner@/.test(first.text), "no address leaves the site");
  assert.equal(sql("select count(*), sum(crc32(option_value)) from wp_options where option_name not like '%transient%' and option_name not in ('cron')"), before, "nothing is stored");

  // Visitors stay out; everyone who can do more is in, however they got it.
  // In SQL: WordPress takes a while to hash 1500 passwords.
  sql("insert into wp_users (user_login, user_pass, user_email, user_registered) select concat('v', seq), '', concat('v', seq, '@example.net'), now() from seq_1_to_1500; insert into wp_usermeta (user_id, meta_key, meta_value) select ID, 'wp_capabilities', 'a:1:{s:10:\"subscriber\";b:1;}' from wp_users where user_login like 'v%'");
  wp("user", "create", "ed", "ed@example.com", "--role=editor");
  php("$u = new WP_User( wp_insert_user( array( 'user_login' => 'sly', 'user_pass' => 'x', 'user_email' => 'sly@mail.invalid', 'role' => 'subscriber' ) ) ); $u->add_cap( 'manage_options' );");
  php("add_role( 'SUBSCRIBER', 'Subscriber', array( 'read' => true, 'install_plugins' => true ) ); wp_insert_user( array( 'user_login' => 'look', 'user_pass' => 'x', 'user_email' => 'look@mail.invalid', 'role' => 'SUBSCRIBER' ) );");
  let now = await read();
  assert.deepEqual(now.accounts.map((a: any) => a.can), [["administrator"], ["editor"], ["subscriber", "manage_options"], ["SUBSCRIBER"]]);

  // Written straight into the database in ways that WordPress still takes for an administrator, or for a plugin that is on.
  const odd = ['a:1:{s:13:"administrator";b:0;}', ' a:1:{s:13:"administrator";b:1;}', '\na:2:{s:10:"subscriber";b:1;s:13:"administrator";s:0:"";}'];
  for (const [i, caps] of odd.entries()) {
    const id = Number(wp("user", "create", `odd${i}`, `odd${i}@mail.invalid`, "--porcelain"));
    sql(`update wp_usermeta set meta_value='${caps}' where user_id=${id} and meta_key='wp_capabilities'`);
    assert.equal(php(`echo user_can( ${id}, 'install_plugins' ) ? 'yes' : 'no';`), "yes", caps);
    const found = (await read()).accounts.find((a: any) => a.id === id);
    assert(found?.can.includes("administrator"), caps);
  }
  // Nobody that WordPress lets do more than read is left out, and nobody else is in.
  now = await read();
  const more = php("foreach ( get_users( array( 'fields' => 'ID', 'number' => -1 ) ) as $id ) { $u = new WP_User( $id ); if ( array_diff( array_keys( array_filter( $u->allcaps ) ), array( 'read', 'level_0', 'subscriber' ) ) ) echo $id, ' '; }");
  assert.deepEqual(more.trim().split(" ").map(Number).sort((a, b) => a - b), now.accounts.map((a: any) => a.id));
  // A right that is added to a role shows in what the accounts with it can do.
  const setsOf = (data: any) => data.accounts.find((a: any) => a.can[0] === "editor").sets;
  php("get_role( 'editor' )->add_cap( 'edit_users' );");
  assert.notDeepEqual(setsOf(await read()), setsOf(now));

  // An administrator that another plugin hides from every list of WordPress, as in the attack.
  const ghost = Number(wp("user", "create", "ghost", "ghost@mail.invalid", "--role=administrator", "--porcelain"));
  docker(["exec", "-i", `${N}-web`, "sh", "-c", "mkdir -p wp-content/plugins/made-up wp-content/mu-plugins && cat > wp-content/plugins/made-up/made-up.php"], `<?php
/* Plugin Name: Made up
Version: 2.0 */
add_action( 'pre_user_query', function ( $q ) { global $wpdb; $q->query_where .= ' AND ' . $wpdb->users . ".user_login <> 'ghost'"; } );
add_filter( 'all_plugins', function ( $p ) { unset( $p['made-up/made-up.php'] ); return $p; } );
`);
  docker(["exec", "-i", `${N}-web`, "sh", "-c", "cat > wp-content/mu-plugins/always.php; echo '<?php' > wp-content/plugins/nameless.php; echo '<?php // drop-in' > wp-content/db-error.php"], "<?php // no name at all\n");
  wp("plugin", "activate", "made-up");
  sql(`update wp_options set option_value=' a:3:{i:0;s:19:"made-up/made-up.php";i:1;s:12:"nameless.php";i:2;s:21:"nightdog/nightdog.php";}' where option_name='active_plugins'`);
  now = await read();
  assert.deepEqual(now.accounts.filter((a: any) => a.hidden).map((a: any) => [a.id, a.can]), [[ghost, ["administrator"]]]);
  const active = now.plugins.filter((p: any) => p.active).map((p: any) => [p.file, p.version]);
  assert.deepEqual(active.sort(), [["made-up/made-up.php", "2.0"], ["mu-plugins/always.php", ""], ["nameless.php", ""], ["nightdog/nightdog.php", "1.0.0"], ["wp-content/db-error.php", ""]]);

  // Keys and sign-ins, without anything that can be used.
  const secret = php(`echo WP_Application_Passwords::create_new_application_password( ${ghost}, array( 'name' => 'x' ) )[0];`);
  php(`$_SERVER['REMOTE_ADDR'] = '192.0.2.77'; WP_Session_Tokens::get_instance( ${ghost} )->create( time() + 3600 ); $_SERVER['REMOTE_ADDR'] = '2001:db8:1:2:3:4:5:6'; WP_Session_Tokens::get_instance( ${ghost} )->create( time() + 3600 ); WP_Session_Tokens::get_instance( ${ghost} )->create( time() - 5 );`);
  const last = await ask();
  const seen = last.json.accounts.find((a: any) => a.id === ghost);
  assert.equal(seen.keys.length, 1);
  assert.deepEqual(seen.signIns.map((s: any) => s.network).sort(), ["192.0.2.0", "2001:db8:1:2::"]);
  const stored = sql(`select meta_value from wp_usermeta where user_id=${ghost} and meta_key in ('session_tokens','_application_passwords')`) + sql("select user_pass from wp_users");
  for (const hash of stored.match(/\$[\w$./+=-]{20,}|[0-9a-f]{64}/g) ?? []) assert(!last.text.includes(hash), "a hash left the site");
  assert(stored.match(/[0-9a-f]{64}/g)!.length >= 2 && !last.text.includes(secret));

  // Off is silence, not an empty list.
  if (process.argv.includes("--keep")) console.log(`Kept at http://localhost:8099, key ${KEY}`);
  wp("plugin", "deactivate", "nightdog");
  assert.equal((await ask()).json.code, "rest_no_route");
  if (process.argv.includes("--keep")) wp("plugin", "activate", "nightdog");
  const log = docker(["logs", `${N}-web`]);
  assert(!/PHP (?:Warning|Notice|Fatal|Deprecated).*nightdog\.php/.test(log), log.slice(-2000));
  console.log("The plugin does what it should.");
} finally {
  if (!process.argv.includes("--keep")) down();
  rmSync(dir, { recursive: true, force: true });
}
