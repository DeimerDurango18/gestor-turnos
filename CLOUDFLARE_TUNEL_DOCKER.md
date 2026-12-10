# Cloudflare Tunnel con Docker - Enfoque Recomendado

Este enfoque es más estable que la instalación manual en Windows porque:

- El container cloudflared gestiona sus propias credenciales
- Se reinicia automáticamente con `restart: unless-stopped`
- No necesita exponer puertos en el firewall del VPS
- Funciona consistente tanto en desarrollo como en producción

## Estado Actual de tu Sistema

El túnel `gestor-turnos` ya existe en Cloudflare con ID:
```
0474d520-d6b8-40d2-81d1-b0b7273aa2e6
```

Pero el archivo de credenciales JSON faltante en Windows. La solución es usar Docker.

## Pasos para Desplegar con Docker

### 1. Asegúrate de que Docker esté corriendo

```powershell
docker status
```

### 2. Verifica tu archivo .env tiene el token

El token se pasa mediante variable de entorno. Actualmente en `.env` tienes puesto:
```
CLOUDFLARED_TUNNEL_TOKEN=REPLACE_CON_TU_TOKEN_DE_CLOUDFLARE
```

Necesitas reemplazar esto con el token real que obtuviste cuando creaste el túnel en Cloudflare.

**Para obtener el token:**
- Ve a https://dash.cloudflare.com/cloudflare-tunnels
- O ejecuta en Windows: `cloudflared tunnel list`
- Copia el token asociado a tu túnel `gestor-turnos`

### 3. Levantar los contenedores

```powershell
docker compose up -d
```

### 4. Verifica que todo funcione

```powershell
docker compose ps
```

Deberías ver:
```
NAME                      STATUS              PORTS
gestor-turnos-app         running             ...
gestor-turnos-cloudflared running             ...
```

### 5. Prueba la aplicación

Accede a: `https://turnos.durangosys.com`

Deberías ver tu Gestor de Turnos con HTTPS automático.

## ¿Por qué este enfoque es mejor?

| Característica | Enfoque Windows Manual | Enfoque Docker |
|----------------|------------------------|----------------|
| Gestión de credenciales | Archivo JSON en Windows | Variable de entorno en .env |
| Reinicio automático | Necesita script manual | `restart: unless-stopped` |
| Exposición de puertos | Requiere abrir 80/443 | Solo conexiones salientes |
| Actualizaciones | Manual | Automáticas via imagen `latest` |
| Consistencia | Variable en cada máquina | Igual en todos lados |

## Si Prefieres Continuar con la Instalación Manual en Windows

Si aún quieres intentar la instalación manual en Windows, aquí tienes los pasos adicionales:

### Paso A: Obtener el archivo de credenciales

El archivo JSON de credenciales debería estar en:
```
C:\Users\ddurango\.cloudflared\0474d520-d6b8-40d2-81d1-b0b7273aa2e6.json
```

Si no existe, puedes regenerarlo:

1. En Cloudflare Dashboard: https://dash.cloudflare.com/cloudflare-tunnels
   - Selecciona tu túnel `gestor-turnos`
   - Haz clic en "Re-run" o "Download credentials"

O ejecuta:
```powershell
cloudflared tunnel create gestor-turnos
# (elige "Sobreescribir" si ya existe)
```

### Paso B: Ejecutar el tunnel manualmente

```powershell
# Navega a la carpeta
cd C:\PROYECTOS\Gestor_Turnos_MVP\gestor-turnos

# Ejecuta el tunnel en segundo plano
cloudflared tunnel run gestor-turnos --no-autoupdate &
```

### Paso C: Verificar funcionamiento

Abre `https://turnos.durangosys.com` en tu navegador.

---

## Recomendación

**Usa el enfoque Docker** (recomendado):

1. Reemplaza `CLOUDFLARED_TUNNEL_TOKEN=REPLACE_CON_TU_TOKEN_DE_CLOUDFLARE` en `.env` con tu token real
2. Ejecuta `docker compose up -d`
3. Accede a `https://turnos.durangosys.com`

Esto evitará el problema del archivo JSON faltante y te dará una configuración de producción más estable.