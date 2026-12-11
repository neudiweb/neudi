import * as React from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from '@/contexts/ThemeContext';

/**
 * Página pública de la política de privacidad de Neudi.
 * Ruta: /privacidad — se usa también como URL de política de privacidad
 * en la configuración de OAuth de Google Cloud Console.
 */
export function PrivacidadPage() {
  const { isDark } = useTheme();

  const h2 = `text-base font-bold mb-2 ${isDark ? 'text-zinc-100' : 'text-zinc-900'}`;
  const p = `text-sm leading-relaxed mb-2 ${isDark ? 'text-zinc-300/80' : 'text-zinc-600'}`;
  const li = `text-sm leading-relaxed ${isDark ? 'text-zinc-300/80' : 'text-zinc-600'}`;

  return (
    <div className={`min-h-screen transition-colors duration-700 ${isDark ? 'bg-zinc-950' : 'bg-zinc-50'}`}>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <Link
          to="/"
          className={`inline-flex items-center gap-2 text-sm mb-8 ${isDark ? 'text-zinc-400 hover:text-zinc-200' : 'text-zinc-500 hover:text-zinc-800'}`}
        >
          ← Volver a Neudi
        </Link>

        <div className="flex items-center gap-3 mb-2">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-accent-600 to-accent-700 flex items-center justify-center shadow-lg shadow-accent-500/20">
            <span className="text-base font-black text-white">N</span>
          </div>
          <h1 className={`text-2xl font-bold tracking-tight ${isDark ? 'text-white' : 'text-zinc-900'}`}>
            Política de privacidad
          </h1>
        </div>
        <p className={`text-xs mb-8 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>
          Última actualización: 11 de diciembre de 2026
        </p>

        <section className="mb-6">
          <h2 className={h2}>1. Quiénes somos</h2>
          <p className={p}>
            Neudi es una plataforma que permite a los negocios administrar sus turnos y
            reservas online. Esta política explica qué datos personales recogemos cuando
            usás el sitio y los servicios, y cómo los tratamos.
          </p>
        </section>

        <section className="mb-6">
          <h2 className={h2}>2. Qué datos recogemos</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li className={li}>
              <strong>Cuenta:</strong> nombre y correo electrónico; foto de perfil si iniciás
              sesión con una cuenta de Google.
            </li>
            <li className={li}>
              <strong>Negocio:</strong> nombre del negocio, servicios, horarios y
              configuración cargada por el dueño o su equipo.
            </li>
            <li className={li}>
              <strong>Turnos:</strong> nombre del cliente, teléfono, servicio(s) elegido(s) y
              fecha/hora de la reserva.
            </li>
            <li className={li}>
              <strong>Datos técnicos:</strong> registros de acceso necesarios para que el
              servicio funcione.
            </li>
          </ul>
        </section>

        <section className="mb-6">
          <h2 className={h2}>3. Para qué los usamos</h2>
          <p className={p}>
            Para crear y administrar turnos, enviar notificaciones (confirmaciones y
            recuperación de contraseña), mostrar la página pública de cada negocio y
            procesar pagos cuando el negocio lo habilita.
          </p>
        </section>

        <section className="mb-6">
          <h2 className={h2}>4. Con quién compartimos los datos</h2>
          <p className={p}>
            Usamos proveedores de servicios necesarios para que Neudi funcione:
          </p>
          <ul className="list-disc pl-5 space-y-1 mb-2">
            <li className={li}>Supabase: base de datos y autenticación de usuarios.</li>
            <li className={li}>Google: inicio de sesión opcional y calendario.</li>
            <li className={li}>Mercado Pago: cobros opcionales de señas y turnos.</li>
            <li className={li}>Proveedor de correo: envío de notificaciones.</li>
          </ul>
          <p className={p}>
            No vendemos tus datos ni los usamos con fines de publicidad de terceros.
          </p>
        </section>

        <section className="mb-6">
          <h2 className={h2}>5. Tus derechos</h2>
          <p className={p}>
            Según la Ley de Protección de Datos Personales de la República Argentina
            (N° 25.326), podés solicitar el acceso, la corrección o la eliminación de tus
            datos personales. Para ejercer estos derechos, escribinos desde el correo con
            el que te registraste a{' '}
            <a
              href="mailto:jorgeeneuendorf@gmail.com"
              className={`font-semibold underline ${isDark ? 'text-accent-300' : 'text-accent-700'}`}
            >
              jorgeeneuendorf@gmail.com
            </a>
            .
          </p>
        </section>

        <section className="mb-6">
          <h2 className={h2}>6. Conservación y seguridad</h2>
          <p className={p}>
            Conservamos los datos mientras la cuenta del negocio esté activa. Aplicamos
            medidas de seguridad estándar de la industria: conexiones cifradas y control
            de acceso por rol (dueño, administradores y empleados).
          </p>
        </section>

        <section className="mb-6">
          <h2 className={h2}>7. Cambios en esta política</h2>
          <p className={p}>
            Podemos actualizar esta política ocasionalmente. La versión vigente siempre
            estará publicada en esta página, con su fecha de actualización.
          </p>
        </section>

        <section>
          <h2 className={h2}>8. Contacto</h2>
          <p className={p}>
            Para cualquier consulta sobre esta política:{' '}
            <a
              href="mailto:jorgeeneuendorf@gmail.com"
              className={`font-semibold underline ${isDark ? 'text-accent-300' : 'text-accent-700'}`}
            >
              jorgeeneuendorf@gmail.com
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}