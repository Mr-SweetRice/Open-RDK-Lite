# Resumo do projeto — Construtor de Robôs 3D

Registro da etapa de modelagem de setembro de 2026. [Guia atual do Hub](../web/README.md)

## Objetivo
Eu criei um prototipo de teste para a parte de modelagem de robôs do Open-RDK lite
Aplicação web local para montar robôs modulares voltados à impressão 3D. O usuário posiciona peças sobre uma grade de 5 × 5 × 5 mm, visualiza a montagem em 3D, salva o projeto em JSON e exporta um STL validado.

## Recursos principais

- Editor 3D em português, construído com React, TypeScript e Three.js.
- Peças disponíveis: cubo, prisma triangular (rampa), pirâmide, canto e módulo de tração N20.
- Ferramentas para adicionar, remover, pintar, mover, girar, desfazer/refazer e centralizar a câmera.
- Orientação das peças pela face selecionada, incluindo faces inclinadas; rotação em passos de 90°.
- Salvamento automático no navegador e importação/exportação de projetos JSON.
- Exportação de STL binário para impressão, com escala em milímetros e base posicionada em Z = 0.
- Validação geométrica: exige uma montagem conectada por faces e bloqueia contatos somente por ponta ou aresta, superfícies abertas e geometrias inválidas.

## Módulo de tração N20

O arquivo fonte `web/Modules/Traction N20.step` foi convertido para o ativo `web/src/modeling/assets/traction-n20.json`. Apenas o componente imprimível `Corpo:1` participa da união e do STL; motor, engrenagens, roda e parafusos são referências visuais.

- Corpo imprimível: 15 × 15 × 25 mm (3 × 3 × 5 células).
- Até 32 módulos por projeto; as caixas envolventes dos módulos não podem se sobrepor.
- A conversão específica do módulo é refeita com `npm run prepare:traction`.
- Não há simulação mecânica, verificação de folgas nem análise de suportes/resistência para impressão.

## Arquitetura

| Área | Arquivos principais | Responsabilidade |
| --- | --- | --- |
| Interface e cena | `web/src/modeling/Modeling.tsx`, `web/src/modeling/Editor.tsx` | Controles, estado, renderização Three.js e interação do editor. |
| Modelo e formas | `web/src/modeling/` | Grade, blocos, histórico, formas e orientação física. |
| Malha e validação | `web/src/modeling/mesh.ts`, `polyMesh.ts`, `validation.ts` e `cad.ts` | Geração da fronteira, união CAD, validação e preparação para impressão. |
| Arquivos | `web/src/modeling/io.ts` | Serialização JSON, importação, geração e download de STL. |
| Tração N20 | `web/src/modeling/traction.ts`, `web/src/modeling/assets/`, `web/scripts/` | Dados convertidos do STEP e pipeline de importação. |
| Testes | `web/src/modeling/*.test.ts`, `web/tests/*.spec.ts` | Testes unitários e testes de interface no navegador. |

## Tecnologia e distribuição

O projeto usa Vite, React 19, Three.js, Manifold 3D e OpenCascade via `occt-import-js`. O build gera `web/dist/index.html`. A modelagem funciona offline no Chrome ou Edge.

## Comandos

```sh
npm ci                    # instala as dependências
npm run dev               # inicia o ambiente local
npm test                  # executa os testes unitários
npm run test:ui           # executa os testes de interface (Chrome)
npm run prepare:traction  # reconverte o STEP da tração N20
npm run build             # gera dist/index.html
```

## Estado verificado

Em 17/09/2026, os testes unitários foram executados com sucesso: **103 testes em 4 arquivos**. A compilação TypeScript e o build de produção também foram concluídos com sucesso, gerando `dist/index.html`.

## Limites atuais

- Máximo de 20.000 blocos; coordenadas entre −10.000 e 10.000, com Y ≥ 0.
- Arquivos JSON de até 10 MB.
- A validação e as uniões são síncronas; projetos grandes podem causar pausas breves.
- A grade visual tem 200 células, embora seja possível colocar peças além dela.
- O STL não armazena cores e não substitui a preparação em um fatiador.
