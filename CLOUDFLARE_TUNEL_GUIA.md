# Configuración de Cloudflare Tunnel para Gestor de Turnos

## Resumen

Esta configuración reemplaza la dependencia de nginx + Let's Encrypt con un Cloudflare Tunnel (cloudflared), lo que hace la aplicación más estable y segura al:

- **No requerir puertos abiertos** en el firewall del VPS (cloudflared usa conexiones salientes)
- **Automático HTTPS** con certificados de Cloudflare (sin certbot)
- **Reconexión automática** si el tunnel se corta
- **Mejor estabilidad** usando la red global de Cloudflare

## Archivos Modificados

### 1. docker-compose.yml
Se agregó el servicio `cloudflared` que se ejecuta junto con la aplicación Node.js.

```yaml
services:
  app:
    # ... configuración existente ...
    healthcheck:
      test: ["CMD", "curl", "-f", "http://127.0.0.1:3000/api/health"]
      interval: 30s
      timeout: 5s
      start_period: 30s
      retries: 3

  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: gestor-turnos-cloudflared
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      - CLOUDFLARED_TUNNEL_TOKEN=${CLOUDFLARED_TUNNEL_TOKEN}
    depends_on:
      - app
    volumes:
      - /etc/cloudflared:/etc/cloudflared
    log: info
```

### 2. .env
Se agregó la variable para el token del túnel:

```
CLOUDFLARED_TUNNEL_TOKEN=REPLACE_CON_TU_TOKEN_DE_CLOUDFLARE
```

### 3. deploy/nginx/turnos.durangosys.com.conf
Simplificado para evitar conflictos con cloudflared. Ahora funciona como fallback o para acceso interno.

### 4. etc/cloudflared/config.yml
Configuración de ingress para Cloudflare:

```yaml
tunnel: auto
credentials-file: /etc/cloudflared/credentials.json

ingress:
  - hostname: turnos.durangosys.com
    service: http://app:3000
    to: http

  - service: "status:404"

log: info
```

### 5. INICIAR_TUNEL.bat
Script mejorado para iniciar la aplicación y el túnel Cloudflare en Windows.

## Pasos para Configurar

### Paso 1: Crear el túnel en Cloudflare

Necesitas una cuenta en Cloudflare. Ejecuta en la línea de comando (Windows PowerShell o CMD) dentro de la carpeta del proyecto:

```powershell
cd C:\PROYECTOS\Gestor_Turnos_MVP\gestor-turnos
cloudflared tunnel create turnos
```

Esto te dará un ID de túnel. El comando también crearán automáticamente el archivo `etc/cloudflared/credentials.json`.

### Paso 2: Obtener y configurar el token

Después de crear el túnel, cloudflared te mostrará un token. Copia ese token y agrégalo al archivo `.env`:

```
CLOUDFLARED_TUNNEL_TOKEN=tu-token-aqui-que-te-dio-cloudflared
```

### Paso 3: Configurar el DNS en Cloudflare

En el panel de Cloudflare para el dominio `durangosys.com`, crea un registro DNS:

```
Tipo: A
Nombre: turnos
Valor: IP_PÚBLICA_DEL_VPS
TTL: Automático
```

### Paso 4: Levantar los contenedores

```powershell
docker compose up -d
```

Verifica que everything esté corriendo:

```powershell
docker compose ps
```

Deberías ver ambos contenedores en ejecución:
- `gestor-turnos-app`
- `gestor-turnos-cloudflared`

### Paso 5: Verificar el funcionamiento

Accede a `https://turnos.durangosys.com` y deberías ver la aplicación. Cloudflare maneja automáticamente el redirect de HTTP a HTTPS y la emisión de certificados.

## Ventajas sobre la configuración anterior

| Problema Anterior | Solución con Cloudflare Tunnel |
|-------------------|--------------------------------|
| Necesita puertos 80/443 abiertos en firewall | Conexiones salientes solo, ningún puerto entrante necesario |
| Renovación de certificados Let's Encrypt | Cloudflare emite y renueva certificados automáticamente |
| Dependencia de nginx para proxy | cloudflared maneja el proxy directamente a localhost:3000 |
| El subdominio deja de funcionar si nginx cae | cloudflared con restart: unless-stopped reinicia automáticamente |
| Configuración manual de SSL | Certificados gestionados por Cloudflare, sin configuración |

## Solución de Problemas

### Si la aplicación no carga:

1. Revisa los logs: `docker compose logs cloudflared`
2. Verifica que el token sea correcto en el `.env`
3. Confirma que SQL Server esté accesible desde el contenedor

### Si da error de conexión a SQL Server:

La aplicación tiene lógica interna de reintentos (hasta 12 intentos con 5 segundos de delay). Si SQL Server no está listo al inicio, la app intentará conectarse varias veces.

### Si el tunnel se desconecta:

El contenedor tiene `restart: unless-stopped`, por lo que se reiniciará automáticamente. Puedes verificar el estado con `docker compose logs cloudflared`.

### Para entrar al modo sin túnel:

Si necesitas acceder directamente sin el túnel Cloudflare, puedes detener el servicio cloudflared y usar nginx tradicional, o comentar el servicio en docker-compose.yml.