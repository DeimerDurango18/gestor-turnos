import { useEffect, useState } from "react";
import { solicitarApi } from "../../servicios/clienteApi.js";
import "./estilos.css";

function VistaIngreso() {
  const [usuario, establecerUsuario] = useState(null);
  const [identificador, establecerIdentificador] = useState("");
  const [contrasena, establecerContrasena] = useState("");
  const [cargando, establecerCarga] = useState(
    Boolean(localStorage.getItem("gt_token")),
  );
  const [enviando, establecerEnvio] = useState(false);
  const [mensajeError, establecerMensajeError] = useState("");

  useEffect(() => {
    const tokenGuardado = localStorage.getItem("gt_token");
    if (!tokenGuardado) {
      establecerCarga(false);
      return;
    }

    const solicitud = new AbortController();
    async function restaurarSesion() {
      try {
        const respuesta = await solicitarApi("/api/auth/me", {
          headers: { Authorization: `Bearer ${tokenGuardado}` },
          signal: solicitud.signal,
        });
        establecerUsuario(respuesta.user);
      } catch (errorSesion) {
        if (errorSesion.name === "AbortError") return;
        if (errorSesion.status === 401) {
          localStorage.removeItem("gt_token");
        }
        establecerMensajeError(errorSesion.message);
      } finally {
        establecerCarga(false);
      }
    }

    restaurarSesion();
    return () => solicitud.abort();
  }, []);

  async function iniciarSesion(evento) {
    evento.preventDefault();
    establecerEnvio(true);
    establecerMensajeError("");

    try {
      const respuesta = await solicitarApi("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: identificador,
          password: contrasena,
        }),
      });
      localStorage.setItem("gt_token", respuesta.token);
      establecerUsuario(respuesta.user);
      establecerContrasena("");
    } catch (errorInicioSesion) {
      establecerMensajeError(errorInicioSesion.message);
    } finally {
      establecerEnvio(false);
    }
  }

  function cerrarSesion() {
    localStorage.removeItem("gt_token");
    establecerUsuario(null);
  }

  const enlaceAplicacionOperativa = import.meta.env.DEV
    ? "http://localhost:3000/"
    : "/";

  return (
    <main className="pagina">
      <section className="tarjeta" aria-labelledby="titulo-principal">
        <div className="marca" aria-hidden="true">
          GT
        </div>
        <p className="sobrelinea">Gestión de personal</p>
        <h1 id="titulo-principal">Gestor de turnos</h1>
        {cargando ? (
          <p className="estado" role="status">
            Comprobando la sesión…
          </p>
        ) : usuario ? (
          <div className="sesion">
            <p className="descripcion">
              Sesión iniciada como <strong>{usuario.name}</strong>.
            </p>
            <p className="rol-usuario">
              Perfil:{" "}
              {usuario.role === "ADMIN" ? "Administrador" : "Colaborador"}
            </p>
            <a className="enlace-aplicacion" href={enlaceAplicacionOperativa}>
              Abrir la aplicación de turnos
            </a>
            <button
              className="boton-secundario"
              onClick={cerrarSesion}
              type="button"
            >
              Cerrar sesión
            </button>
          </div>
        ) : (
          <>
            <p className="descripcion">
              Ingresa con tu cuenta para continuar. La sesión también es válida
              en la aplicación operativa actual.
            </p>
            <form className="formulario" onSubmit={iniciarSesion}>
              <label>
                Usuario
                <input
                  autoComplete="username"
                  name="username"
                  onChange={(evento) =>
                    establecerIdentificador(evento.target.value)
                  }
                  placeholder="Tu usuario"
                  required
                  value={identificador}
                />
              </label>
              <label>
                Contraseña
                <input
                  autoComplete="current-password"
                  name="password"
                  onChange={(evento) =>
                    establecerContrasena(evento.target.value)
                  }
                  placeholder="Tu contraseña"
                  required
                  type="password"
                  value={contrasena}
                />
              </label>
              {mensajeError && (
                <p className="mensaje-error" role="alert">
                  {mensajeError}
                </p>
              )}
              <button
                className="enlace-aplicacion boton-principal"
                disabled={enviando}
                type="submit"
              >
                {enviando ? "Ingresando…" : "Ingresar"}
              </button>
            </form>
            <a
              className="enlace-recuperacion"
              href={enlaceAplicacionOperativa}
            >
              Recuperar contraseña en la aplicación actual
            </a>
          </>
        )}
      </section>
    </main>
  );
}

export default VistaIngreso;
