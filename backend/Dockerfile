FROM golang:1.23-alpine AS builder

WORKDIR /app
ARG GOPROXY=https://goproxy.cn,direct
ENV GOPROXY=${GOPROXY}

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /yaerp-server .

FROM alpine:3.19
ARG ALPINE_MIRROR=mirrors.aliyun.com
RUN sed -i "s/dl-cdn.alpinelinux.org/${ALPINE_MIRROR}/g" /etc/apk/repositories && apk --no-cache add ca-certificates tzdata postgresql16-client chromium nss freetype harfbuzz ttf-freefont
COPY --from=builder /app/internal/service/assets/fonts/NotoSansSC.ttf /usr/share/fonts/truetype/yaerp/NotoSansSC.ttf
RUN fc-cache -fv
ENV TZ=Asia/Shanghai

COPY --from=builder /yaerp-server /yaerp-server

EXPOSE 8080
CMD ["/yaerp-server"]
