#!/bin/bash
# build อิมเมจสำหรับ server แล้ว push ขึ้น registry (รันบนเครื่อง dev)
#   deploy/push.sh v1.0.0     push ขึ้น registry บน server ผ่าน SSH tunnel (เปิด tunnel ก่อน ดู docs/deploy.md)
# ไม่บังคับ: REGISTRY, PLATFORM (ค่าปกติ linux/amd64 ของ Lightsail/EC2 x86), FRONTEND_DIR, OUTPUT=--load (build อย่างเดียว)
set -euo pipefail

TAG=${1:?ระบุ tag เช่น deploy/push.sh v1.0.0}
# ปลายทางของ tunnel บนเครื่องนี้ มองจากใน Docker (server จะ pull ด้วยชื่อ localhost:5000)
REGISTRY=${REGISTRY:-host.docker.internal:5055}
PLATFORM=${PLATFORM:-linux/amd64}
OUTPUT=${OUTPUT:---push}

root=$(cd "$(dirname "$0")/.." && pwd)
frontend=${FRONTEND_DIR:-$root/../fe-qol-log}

build() {
    local image="$REGISTRY/$1:$TAG"
    if [[ $OUTPUT == --push && $REGISTRY == host.docker.internal:* ]]; then
        # HTTP ธรรมดาอยู่แค่ช่วง Docker ถึง tunnel ในเครื่อง ช่วงข้ามเน็ตเข้ารหัสด้วย SSH
        docker buildx build --platform "$PLATFORM" --output "type=image,name=$image,push=true,registry.insecure=true" "$2"
    else
        docker buildx build --platform "$PLATFORM" -t "$image" "$OUTPUT" "$2"
    fi
}

build be-qol-log "$root"
build fe-qol-log "$frontend"

echo "เสร็จ: $REGISTRY/{be,fe}-qol-log:$TAG ($PLATFORM)"
