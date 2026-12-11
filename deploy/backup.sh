#!/bin/bash
# สำรองฐานข้อมูลทุกคืน (รันใน container mongo:8.0 ซึ่งมี mongodump/mongorestore)
#   backup.sh              วนรอเวลา (ค่าปกติของ service) ถ้ายังไม่มี backup ใน 24 ชม. จะทำทันทีก่อน
#   backup.sh now          สำรองหนึ่งครั้งแล้วออก
#   backup.sh list         ดูไฟล์ที่มี
#   backup.sh restore <ไฟล์> <ชื่อฐานปลายทาง>   กู้ไปฐานใหม่ (ไม่ยอมเขียนทับฐานที่ใช้งานอยู่)
set -uo pipefail
umask 077

BACKUP_DIR=${BACKUP_DIR:-/backups}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
# 19:00 UTC = 02:00 เวลาไทย
HOUR_UTC=${BACKUP_HOUR_UTC:-19}

: "${CONNECTION_STRING:?}" "${DATABASE_NAME:?}" "${DATABASE_USERNAME:?}" "${DATABASE_PASSWORD:?}"

log() { echo "$(date -u +%FT%TZ) $*"; }

# แจ้งผลในแชตของเจ้าของ (FR-N8N-06) อิมเมจ mongo ไม่มี curl จึงใช้ fetch ของ mongosh
# token อ่านจาก env ในสคริปต์ ไม่อยู่ใน argument ของ process และไม่พิมพ์ลง log
NOTIFY_JS='(async () => {
    disableTelemetry();
    const env = process.env;
    const base = env.TELEGRAM_API_URL || "https://api.telegram.org";
    const res = await fetch(base + "/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
        method: "POST",
        body: new URLSearchParams({ chat_id: env.OWNER_TELEGRAM_USER_ID, text: env.NOTIFY_TEXT }),
        signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error("telegram " + res.status);
})()'

notify() {
    [[ -n ${TELEGRAM_BOT_TOKEN:-} && -n ${OWNER_TELEGRAM_USER_ID:-} ]] || return 0
    NOTIFY_TEXT=$1 mongosh --nodb --quiet --norc --eval "$NOTIFY_JS" >/dev/null 2>&1 || log "notify failed"
}

# รหัสผ่านอยู่ในไฟล์ config ชั่วคราว ไม่อยู่ใน argument ของ process
tool() {
    local name=$1 config status
    shift
    config=$(mktemp)
    printf "password: '%s'\n" "${DATABASE_PASSWORD//\'/\'\'}" >"$config"
    "$name" --config="$config" --uri="$CONNECTION_STRING" --username="$DATABASE_USERNAME" \
        --authenticationDatabase=admin "$@"
    status=$?
    rm -f "$config"
    return $status
}

backup() {
    local file
    file="$BACKUP_DIR/$DATABASE_NAME-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
    if tool mongodump --db="$DATABASE_NAME" --gzip --archive="$file.tmp"; then
        mv "$file.tmp" "$file"
        # ลบของเก่าหลังได้ของใหม่แล้วเท่านั้น: ถ้าสำรองล้มต่อเนื่อง ไฟล์เดิมยังอยู่
        find "$BACKUP_DIR" -name "$DATABASE_NAME-*.archive.gz" -mtime +"$KEEP_DAYS" -delete
        log "backup ok: $(basename "$file") $(du -h "$file" | cut -f1)"
        notify "✅ สำรองข้อมูลสำเร็จ $(basename "$file") ($(du -h "$file" | cut -f1))"
    else
        rm -f "$file.tmp"
        log "backup FAILED"
        notify "❌ สำรองข้อมูลไม่สำเร็จ ดู log ด้วย docker compose logs backup"
        return 1
    fi
}

restore() {
    local file="$BACKUP_DIR/$(basename "${1:?ระบุชื่อไฟล์}")" target=${2:?ระบุชื่อฐานปลายทาง}
    [[ -f $file ]] || { log "ไม่พบไฟล์ $file"; return 1; }
    [[ $target =~ ^[A-Za-z0-9_-]{1,38}$ ]] || { log "ชื่อฐานไม่ถูกต้อง"; return 1; }
    [[ $target != "$DATABASE_NAME" ]] || { log "ไม่กู้ทับฐานที่ใช้งานอยู่ ให้กู้ไปชื่อใหม่แล้วเปลี่ยน DATABASE_NAME"; return 1; }
    # ชื่อฐานต้นทางอยู่ในชื่อไฟล์ (ส่วนก่อนเวลา)
    local source
    source=$(basename "$file" .archive.gz)
    source=${source%-*}
    tool mongorestore --gzip --archive="$file" --nsInclude="$source.*" --nsFrom="$source.*" --nsTo="$target.*" &&
        log "restore ok: $source -> $target"
}

case ${1:-schedule} in
now) backup ;;
list) ls -lh "$BACKUP_DIR" ;;
restore) restore "${2:-}" "${3:-}" ;;
schedule)
    trap 'exit 0' TERM INT
    [[ -n $(find "$BACKUP_DIR" -name "$DATABASE_NAME-*.archive.gz" -mmin -1440 -print -quit) ]] || backup
    while true; do
        next=$(date -u -d "today $HOUR_UTC:00" +%s)
        ((next > $(date -u +%s))) || next=$(date -u -d "tomorrow $HOUR_UTC:00" +%s)
        log "next backup at $(date -u -d "@$next" +%FT%TZ)"
        sleep $((next - $(date -u +%s))) &
        wait $!
        backup
    done
    ;;
*)
    echo "usage: backup.sh [now|list|restore <file> <database>]" >&2
    exit 2
    ;;
esac
