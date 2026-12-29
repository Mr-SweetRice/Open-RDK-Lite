import { useEffect, useState } from "react";
import {
  Box,
  CircuitBoard,
  Code2,
  House,
  Puzzle,
  Radio,
  SlidersHorizontal,
} from "lucide-react";
import { Modeling } from "./modeling/Modeling";
import { MODEL_STORAGE_KEY } from "./modeling/model";
import { parseProject } from "./modeling/io";
import { modelDrive, modelWheels, type ModelDrive } from "./modeling/modelDrive";
import { Controller } from "./robot/Controller";
import { MotorTuning } from "./robot/MotorTuning";
import { Programming } from "./robot/Programming";
import robotImage from "./assets/robot-concept.webp";
import "./hub.css";

const sections = [
  { id: "inicio", label: "Início", icon: House },
  { id: "modelagem", label: "Modelagem 3D", icon: Box },
  { id: "programacao", label: "Programação", icon: Code2 },
  { id: "controlador", label: "Controlador", icon: CircuitBoard },
  { id: "motores", label: "Ajuste de motores", icon: SlidersHorizontal },
] as const;

type Page = (typeof sections)[number]["id"];

function getPage(): Page {
  return sections.find(({ id }) => location.hash === `#${id}`)?.id ?? "inicio";
}

export function Hub() {
  const [page, setPage] = useState(getPage);
  const [openedModeling, setOpenedModeling] = useState(page === "modelagem");
  const [drive, setDrive] = useState<ModelDrive | null>(() => {
    try {
      const json = localStorage.getItem(MODEL_STORAGE_KEY);
      return json ? modelDrive(modelWheels(parseProject(json))) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const navigate = () => {
      const next = getPage();
      if (next === "modelagem") setOpenedModeling(true);
      setPage(next);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  return (
    <div
      className={page === "modelagem" ? "hub-shell is-modeling" : "hub-shell"}
    >
      <header className="hub-bar">
        <div className="hub-bar-inner">
          <a href="#inicio" className="hub-brand">
            <span className="hub-mark">
              <CircuitBoard size={22} />
            </span>
            <span>
              RDK Lite <strong>Hub</strong>
            </span>
          </a>
          <nav aria-label="Seções do Hub">
            {sections.map(({ id, label, icon: Icon }) => (
              <a
                key={id}
                href={`#${id}`}
                aria-current={id === page ? "page" : undefined}
              >
                <Icon size={17} aria-hidden="true" /> {label}
              </a>
            ))}
          </nav>
          <span className="hub-version">Protótipo</span>
        </div>
      </header>
      {page === "inicio" && <Home />}
      {openedModeling && (
        <div hidden={page !== "modelagem"} className="hub-modeling">
          <Modeling active={page === "modelagem"} onDriveChange={setDrive} />
        </div>
      )}
      {page === "programacao" && <Programming drive={drive} />}
      {page === "controlador" && <Controller />}
      {page === "motores" && <MotorTuning />}
    </div>
  );
}

function Home() {
  return (
    <main className="hub-home">
      <div className="hub-home-inner">
        <section className="hub-hero" aria-labelledby="hub-title">
          <div className="hub-hero-copy">
            <p className="hub-kicker">Open-RDK Lite</p>
            <h1 id="hub-title">
              Projete e programe <em>seu robô.</em>
            </h1>
            <p className="hub-intro">
              Modele um chassi modular para impressão 3D e teste o comportamento
              do robô com programação em blocos.
            </p>
            <div className="hub-hero-actions">
              <a href="#modelagem" className="hub-button hub-primary">
                <Box size={18} /> Abrir modelagem
              </a>
              <a href="#programacao" className="hub-button hub-secondary">
                <Puzzle size={18} /> Programar em blocos
              </a>
            </div>
          </div>
          <figure className="hub-hero-visual">
            <img
              src={robotImage}
              alt="Ilustração conceitual de um robô modular de duas rodas"
              width="1200"
              height="800"
            />
            <figcaption>Conceito de robô modular</figcaption>
          </figure>
        </section>
        <section className="hub-modules" aria-label="Áreas do Hub">
          <a className="hub-module" href="#modelagem">
            <span className="hub-module-icon">
              <Box size={22} />
            </span>
            <div>
              <h2>Modelagem 3D</h2>
              <p>
                Monte peças na grade de 5 mm e exporte o modelo em STL para
                impressão.
              </p>
            </div>
          </a>
          <a className="hub-module" href="#programacao">
            <span className="hub-module-icon hub-lime">
              <Puzzle size={22} />
            </span>
            <div>
              <h2>Programação em blocos</h2>
              <p>
                Encaixe comandos de movimento, controle e luz. Acompanhe o
                trajeto do robô pelos encoders.
              </p>
            </div>
          </a>
          <div className="hub-module hub-hardware">
            <span className="hub-module-icon">
              <Radio size={22} />
            </span>
            <div>
              <h2>Hardware em desenvolvimento</h2>
              <p>
                O controlador e a comunicação com o robô físico estão em
                desenvolvimento.
              </p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

if(location.protocol==="https:" && ["openrdk.com","www.openrdk.com"].includes(location.hostname) && "serviceWorker" in navigator)
  void navigator.serviceWorker.register("/offline.js").catch(()=>console.warn("Cache offline indisponível"));
