<<<<<<< HEAD
document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("form-login");
  const inputUsuario = document.getElementById("usuario");
  const inputSenha = document.getElementById("senha");
  const btnEntrar = document.getElementById("btn-entrar");
  const btnToggle = document.getElementById("toggle-senha");
  const caixaErro = document.getElementById("mensagem-erro");

  function mostrarErro(mensagem) {
    caixaErro.textContent = mensagem;
    caixaErro.hidden = false;
  }

  function limparErro() {
    caixaErro.textContent = "";
    caixaErro.hidden = true;
  }

  btnToggle.addEventListener("click", () => {
    const mostrando = inputSenha.type === "text";
    inputSenha.type = mostrando ? "password" : "text";
    btnToggle.textContent = mostrando ? "Mostrar" : "Ocultar";
  });

  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    limparErro();

    const usuario = inputUsuario.value.trim();
    const senha = inputSenha.value;

    if (!usuario || !senha) {
      mostrarErro("Preencha o usuário e a senha para entrar.");
      return;
    }

    btnEntrar.disabled = true;
    btnEntrar.textContent = "Entrando...";

    try {
      const resposta = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: usuario,
          senha
        })
      });

      const dados = await resposta.json().catch(() => ({}));

      if (!resposta.ok) {
        mostrarErro(dados.erro || "Usuário ou senha inválidos.");
        return;
      }

      window.location.href = "/";
    } catch {
      mostrarErro("Não foi possível conectar ao servidor. Tente novamente.");
    } finally {
      btnEntrar.disabled = false;
      btnEntrar.textContent = "Entrar";
    }
  });
});
=======
document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("form-login");
  const inputUsuario = document.getElementById("usuario");
  const inputSenha = document.getElementById("senha");
  const btnEntrar = document.getElementById("btn-entrar");
  const btnToggle = document.getElementById("toggle-senha");
  const caixaErro = document.getElementById("mensagem-erro");

  function mostrarErro(mensagem) {
    caixaErro.textContent = mensagem;
    caixaErro.hidden = false;
  }

  function limparErro() {
    caixaErro.textContent = "";
    caixaErro.hidden = true;
  }

  btnToggle.addEventListener("click", () => {
    const mostrando = inputSenha.type === "text";
    inputSenha.type = mostrando ? "password" : "text";
    btnToggle.textContent = mostrando ? "Mostrar" : "Ocultar";
  });

  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    limparErro();

    const usuario = inputUsuario.value.trim();
    const senha = inputSenha.value;

    if (!usuario || !senha) {
      mostrarErro("Preencha o usuário e a senha para entrar.");
      return;
    }

    btnEntrar.disabled = true;
    btnEntrar.textContent = "Entrando...";

    try {
      const resposta = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: usuario,
          senha
        })
      });

      const dados = await resposta.json().catch(() => ({}));

      if (!resposta.ok) {
        mostrarErro(dados.erro || "Usuário ou senha inválidos.");
        return;
      }

      window.location.href = "/";
    } catch {
      mostrarErro("Não foi possível conectar ao servidor. Tente novamente.");
    } finally {
      btnEntrar.disabled = false;
      btnEntrar.textContent = "Entrar";
    }
  });
});
>>>>>>> 1bc5a85fa357404d581395bafe9213f2c38c2f26
