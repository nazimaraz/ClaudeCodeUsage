// The last usage each profile fetched, kept on disk so that a new session
// (log in, shell restart) has numbers to show before its first fetch, and
// keeps showing them when that fetch is rate-limited. One small JSON file per
// profile in ~/.cache/claude-usage/last-usage/ (a folder of its own, since
// people keep usage files in ~/.cache/claude-usage/), written owner-only.
//
// No shell imports, like usageClient.js. All I/O is async.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {profileSnapshot} from './usageModel.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function cacheFile(profileId) {
    // The id is the extension's own (see profiles.js), but keep the name to
    // safe characters in any case.
    const name = String(profileId ?? 'default').replace(/[^A-Za-z0-9_-]/g, '_');
    return Gio.File.new_for_path(GLib.build_filenamev([
        GLib.get_user_cache_dir(), 'claude-usage', 'last-usage', `${name}.json`]));
}

// Makes dir if it is missing (not its parents).
function makeDirectory(dir, cancellable) {
    return new Promise((resolve, reject) => {
        dir.make_directory_async(GLib.PRIORITY_DEFAULT, cancellable, (d, res) => {
            try {
                d.make_directory_finish(res);
                resolve();
            } catch (e) {
                if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                    resolve();
                else
                    reject(e);
            }
        });
    });
}

// {usage, profile, fetchedAt} as last saved for the profile, or null when
// there is none or it cannot be read.
export async function loadUsageCache(profileId, cancellable = null) {
    try {
        const file = cacheFile(profileId);
        const bytes = await new Promise((resolve, reject) => {
            file.load_contents_async(cancellable, (f, res) => {
                try {
                    const [ok, data] = f.load_contents_finish(res);
                    resolve(ok ? data : null);
                } catch (e) {
                    reject(e);
                }
            });
        });
        if (!bytes)
            return null;
        const data = JSON.parse(decoder.decode(bytes));
        const fetchedAt = Number(data?.fetchedAt);
        if (!data?.usage || typeof data.usage !== 'object' || !Number.isFinite(fetchedAt))
            return null;
        return {usage: data.usage, profile: data.profile ?? null, fetchedAt};
    } catch {
        return null;
    }
}

// Saves a successful fetch. Failures are logged and otherwise ignored: the
// cache only spares a blank popup, nothing depends on it.
export async function saveUsageCache(profileId, {usage, profile, fetchedAt}, cancellable = null) {
    const file = cacheFile(profileId);
    const data = encoder.encode(JSON.stringify({fetchedAt, usage, profile: profileSnapshot(profile)}));
    try {
        const dir = file.get_parent();
        await makeDirectory(dir.get_parent(), cancellable);
        await makeDirectory(dir, cancellable);
        await new Promise((resolve, reject) => {
            // PRIVATE keeps the file at 0600, like the credentials.
            file.replace_contents_bytes_async(new GLib.Bytes(data), null, false,
                Gio.FileCreateFlags.PRIVATE, cancellable, (f, res) => {
                    try {
                        f.replace_contents_finish(res);
                        resolve();
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    } catch (e) {
        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            console.warn(`claude-usage: could not save the usage cache: ${e.message}`);
    }
}
