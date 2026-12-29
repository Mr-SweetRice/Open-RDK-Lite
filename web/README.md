# RDK Lite Hub

Protótipo local do ambiente Open-RDK Lite, com início, modelagem 3D e programação em blocos. A programação comanda o ESP32 pela rede local e mostra o trajeto do robô pelos encoders.

Na área de modelagem, monte cubos, prismas triangulares, pirâmides e cantos em células de **5 × 5 × 5 mm**, salve um projeto JSON e baixe uma peça STL validada.

## Abrir sem instalar

Depois de compilar o Hub, abra **`dist/index.html`** no Chrome ou Edge. O arquivo inclui o aplicativo, Three.js e fontes. É possível copiar o HTML para outro computador e usar a modelagem ou o editor de programas offline. Para executar Lua e acompanhar a telemetria via Wi-Fi, abra o Hub pelo servidor local.

O rascunho automático pertence ao navegador e à origem/caminho do aplicativo. Ao mudar de navegador, mover o HTML ou limpar os dados do navegador, ele pode deixar de estar disponível. Use **Salvar projeto** para manter uma cópia portátil em JSON.

## Desenvolver e executar

Requer Node.js 20.11 ou superior e npm. Execute os comandos na pasta `web`.

```sh
npm ci
npm run dev
```

Abra o endereço mostrado no terminal, normalmente `http://127.0.0.1:5173`. Os comandos `dev` e `preview` carregam a ponte local para acessar o robô via Wi-Fi.

```sh
npm run build   # gera dist/index.html independente
npm test        # testes unitários do Hub
npm run test:bridge # testes da ponte local com o robô simulado
npm run test:ui # testes de interface; requer Google Chrome instalado e build pronto
```

## Construir, salvar e exportar

### Orientação pela face e prévia contínua — versão 4

- A base do bloco fica voltada para a face apontada: topo, laterais, face inferior ou superfície inclinada. No plano inicial, a base continua voltada para baixo.
- **Girar/Q** gira o bloco sobre a face, mantendo a base em contato. Funciona na colocação e ao usar Mover. A câmera também permite observar a parte inferior da construção.
- A prévia é atualizada imediatamente com o mouse parado. Ela permanece visível ao usar Q, o botão Girar ou ao orbitar a câmera; a rotação não reconstrói todas as instâncias.
- O esquema JSON 4 armazena a normal de montagem (`up`) e, quando necessário, o deslocamento em unidades de grade (`offset`). Projetos anteriores continuam abrindo com sua orientação original. Salvar, abrir, desfazer e refazer preservam a montagem.
- Os testes verificam os seis lados com quatro giros cada, contato em face inclinada e o JSON. No Chrome, o teste inspeciona os pixels verdes da prévia durante giros sucessivos, sem mover o mouse, e verifica a orientação do bloco colocado.

Em superfícies inclinadas, o bloco pode ultrapassar o contorno da célula de referência. A união respeita sua posição física; a geometria abaixo do plano continua bloqueada. Não há encaixe tangencial exato em superfícies curvas de módulos: a orientação usa a normal do triângulo apontado.

### Tração N20 — versão 3

O componente **Corpo:1** de `Modules/Traction N20.step` está integrado ao catálogo **Módulos do Fusion → Tração N20**. A ocorrência `Corpo:1` do STEP corresponde ao componente `Corpo` na hierarquia lida pelo OpenCascade. Foi identificado um único sólido imprimível; os outros **35 sólidos**, incluindo motor, engrenagens, roda e parafuso, aparecem somente como referências visuais.

1. Selecione **Tração N20** e clique na grade. Use **Q / Girar** para orientar o conjunto em passos de 90°.
2. A âncora se desloca em passos de 5 mm. O corpo mede **15 × 15 × 25 mm** nos eixos X/Y/Z do editor (3 × 3 × 5 células). Na colocação sobre o plano, o corpo começa na camada Y = 1, deixando espaço para a roda abaixo dele. A montagem completa preserva suas proporções e posições relativas.
3. Para reposicionar, escolha **Mover (M)**, clique no conjunto, aponte a nova posição e clique novamente. **Q** gira durante a movimentação; **Esc** cancela. Desfazer/refazer também recupera movimento e rotação.
4. Desmarque **Mostrar motor e roda** para inspecionar apenas a geometria imprimível. Esse controle não altera o STL. Pintar um módulo muda a cor do corpo; as partes de referência mantêm suas cores.
5. Construa encostando nas faces do **corpo**, não nas peças visuais. A exportação faz uma união booleana real de `Corpo:1` e dos blocos, remove interfaces internas e bloqueia partes separadas ou contatos inválidos. Dois módulos podem ser conectados por blocos.
6. Salve em JSON para preservar o conjunto. Projetos com módulo usam esquema 3 ou superior e registram a identificação SHA-256 do STEP.

`scripts/import-traction.cjs` lê a montagem em milímetros. `scripts/build-traction.mjs` prepara `src/modeling/assets/traction-n20.json` para o HTML offline. Para reconstruir o ativo, use `npm run prepare:traction` e depois `npm run build`. A conversão é específica deste módulo.

A conversão aplica `(x,y,z) → (x + 7,5, z + 7,5, 24,4 − y)` em milímetros para alinhar o corpo à grade do editor, sem escala. A tesselação usa desvio linear de 0,03 mm. O corpo convertido tem volume aproximado de **2.507,607 mm³**. A união usa Manifold WASM localmente, com verificação independente de arestas, conectividade dos vértices, orientação e volume antes do STL.

Foram testadas as quatro rotações, união por face e por sobreposição, exclusão das peças visuais, ponte entre dois módulos, 4.000 cubos conectados ao módulo, movimento com histórico, referência de ativo no JSON e exportação offline no Chrome. O STL do módulo isolado foi relido e medido: **15 × 25 × 15 mm**, com Z vertical.

Limites específicos: no máximo **32 módulos**; as caixas envolventes das montagens não podem se sobrepor. O editor permite sobreposição entre blocos e o corpo para formar a união, mas não analisa interferência mecânica com motor/roda nem folgas de montagem. O motor é uma referência estática; não há simulação de movimento. Grandes uniões podem pausar brevemente a interface durante o cálculo.

### Formatos e cores — versão 2

- Selecione **Cubo**, **Prisma triangular** (rampa de 45°), **Pirâmide** ou **Canto**. Use **Girar** ou **Q** para rodar o próximo bloco em torno de Y, em passos de 90°.
- Escolha uma das oito cores ou uma cor personalizada. A cor se aplica aos novos blocos. Para recolorir blocos existentes, selecione **Pintar** ou **P** e clique neles. Desfazer/refazer também funciona para pintura.
- As cores são preservadas no salvamento automático e no JSON. **O STL não inclui cores**.
- Os formatos têm volume diferente: cubo 125 mm³, prisma 62,5 mm³, pirâmide aproximadamente 41,667 mm³ e canto aproximadamente 20,833 mm³.
- As células continuam exclusivas: não é possível colocar dois meios blocos na mesma célula. A base se orienta pela face apontada; Q aplica um giro de 90° ao redor da normal dessa face.
- Ao apontar para uma face inclinada, a base fica centrada nessa face e alinhada à sua normal. A célula inteira continua sendo a âncora; um deslocamento local preserva o contato físico. A união CAD valida a superfície final.
- A malha recorta interfaces parciais entre faces triangulares/quadradas e compartilha os vértices das bordas. Contatos apenas por ponta/aresta continuam bloqueados.

Os novos testes verificam todos os formatos nas quatro rotações, junções parciais, volumes, cores, migração de JSON e histórico de pintura. O teste adicional no Chrome verifica seleção de prisma, rotação, cor, pintura, desfazer/refazer, reabertura e download do STL.

1. Escolha **Adicionar** (A). Clique na grade para começar, ou numa face para colocar um cubo vizinho. A prévia verde indica uma célula permitida; coral indica inválida.
2. Escolha **Remover** (R). O cubo apontado fica coral antes do clique.
3. Arraste o botão direito para orbitar, o central para deslocar; use a roda para zoom. **Centralizar** enquadra a construção.
4. Use **Ctrl+Z** e **Ctrl+Shift+Z** para desfazer/refazer. Os botões também estão na barra do editor.
5. **Salvar projeto** baixa um JSON. **Abrir** importa esse arquivo. Arquivos inválidos não substituem o projeto atual. Novo/abrir pedem confirmação se houver mudanças ainda não baixadas em JSON, mesmo com o rascunho automático atualizado.
6. Conecte todos os cubos por faces e resolva os avisos. Quando a geometria estiver válida, **Exportar STL** baixa `robo.stl`.

**No fatiador, selecione milímetros.** STL não contém unidades. A exportação aplica a rotação `(x,y,z) → (x,−z,y)`, escala por 5 e desloca a base para Z = 0. Isso preserva orientação e dimensões: uma fileira de 20 cubos mede 100 mm.

## Organização

- `src/main.tsx` inicia o aplicativo. `src/Hub.tsx` navega entre as telas e passa a geometria do projeto para Programação.
- `src/modeling/` reúne o modelo da grade, a cena Three.js, o catálogo, as uniões CAD, a validação e a exportação STL.
- `src/robot/` reúne as telas de controle e programação, a geração de Lua e a odometria.
- `server/` implementa a ponte local. `shared/` guarda os parâmetros de geometria usados pelo navegador e pela ponte.
- `scripts/` converte os modelos STEP e roda os diagnósticos de bancada. `tests/` contém os testes de interface.

O JSON aceita esquemas de 1 a 5. O 2 registra os formatos, cores e rotações. O 3 acrescenta o catálogo de módulos, o 4 salva orientação pela face e o 5 guarda as associações dos motores. Projetos do esquema 1 continuam abrindo como cubos azuis. Uma `InstancedMesh` por formato desenha os blocos. O movimento do mouse atualiza a seleção e a validação roda ao editar o projeto.

## Verificação do protótipo de modelagem

**103 testes unitários passaram:** cubo de 125 mm³; dois cubos sem face interna; sólido 2³ de 1.000 mm³; fileira de 100 mm; cavidade interna; coordenadas negativas e base elevada; vazio; componentes separados; contatos por aresta/vértice, inclusive com conexão alternativa por faces; superfície aberta; degenerações; orientação invertida; 4.000 cubos; JSON inválido/duplicado; histórico. O STL foi relido com o `STLLoader` do Three.js, verificando dimensões e volume, independentemente do serializador.

**6 testes de interface passaram em Chrome automatizado:** primeira colocação no vazio, colocação por face, remoção, botões e atalhos de histórico, alterações visuais de órbita/deslocamento/zoom sem editar, arrasto esquerdo sem edição acidental, download e reabertura de JSON, persistência após recarregar, download real de STL, importação inválida preservando o projeto, confirmação cancelada/aceita, bloqueio de componentes separados. O HTML independente foi aberto com a rede desligada e uma construção de 4.000 cubos foi importada e editada para 4.001. Capturas de tela foram geradas em `test-results/`.

O registro acima é da etapa de modelagem. Para verificar as dependências de produção da versão instalada, execute `npm audit --omit=dev`.

## Limites do protótipo

- Uso principal em computador com mouse/teclado e WebGL. Chrome foi testado; outros navegadores não foram verificados.
- Até 20.000 cubos e coordenadas entre −10.000 e 10.000, com Y ≥ 0. Arquivos JSON até 10 MB. Grade visual de 200 células; o plano de colocação continua além dela.
- A validação é síncrona: grandes projetos podem causar uma breve pausa por edição. O teste de 4.000 cubos não constitui benchmark de todas as GPUs.
- Não há análise de suportes, resistência mecânica, material ou ajustes de fatiamento. Nenhuma impressão física foi realizada.
- A exportação mantém cavidades e impede contatos não manifold; não repara silenciosamente a construção.

## Documentação oficial consultada

- [React: useEffect e limpeza de efeitos](https://react.dev/reference/react/useEffect)
- [Three.js: InstancedMesh e atualização das instâncias](https://threejs.org/docs/pages/InstancedMesh.html)
- [Three.js: OrbitControls e configuração dos botões](https://threejs.org/docs/pages/OrbitControls.html)
- [Vite: execução e build](https://vite.dev/guide/)
- [OpenCascade para JavaScript: leitura de STEP e hierarquia](https://github.com/kovacsv/occt-import-js)
- [Manifold: inicialização, operações e memória WASM](https://manifoldcad.org/docs/jsapi/documents/Using_Manifold.html)

Versões exatas e dependências transitivas estão registradas em `package-lock.json`. O projeto usa Vite 6 para compatibilidade com o Node disponível no computador.

## Executar Lua no robô via Wi-Fi

Abra [Programação no Hub local](http://127.0.0.1:5194/#programacao). **Executar**
no editor de blocos converte a sequência em Lua e envia o código-fonte ao
ESP32. **Código Lua** permite gerar dos blocos, editar o texto e executar.
A biblioteca da placa tem oito espaços. Use **Gravar na placa**, **Carregar**
ou **Executar salvo** para gerenciar os programas persistidos.

Os blocos **Avançar**, **Recuar** e **Girar** aceitam de 30 a 750 RPM. Programas
antigos abrem com 80 RPM. Use **Motores** na Modelagem 3D para associar os canais
e definir a geometria usada no controle e na odometria. O ESP32 usa os encoders
para reduzir o RPM perto do alvo e aplicar o freio. **Parar** cancela o programa
e confirma o PWM zero. A trajetória acompanha as rodas mesmo entre execuções.

Para testar no hardware com as rodas suspensas e M1/M4 conectados, defina
`$env:RDK_WIFI_CHECK = '1'` no PowerShell e execute
`npm run test:ui -- tests/robot-wifi.spec.ts`. Libere a sessão do robô antes
do ensaio. A documentação da API Lua está no [README do projeto](../README.md).

## Motores e odometria pelo modelo

Na **Modelagem 3D**, abra **Motores** e clique no motor ou na roda na cena.
Associe a roda selecionada a um dos canais M1 a M4 e escolha **Esquerda** ou **Direita** olhando na direção de
avanço. Escolha **Auxiliar** para um motor que não participa da odometria.
A associação segue a peça ao movê-la e fica no JSON do projeto.

A programação usa a distância entre as linhas centrais das rodas dos dois
lados, perpendicular à direção de avanço. Dois motores de um mesmo lado
contribuem pela média de suas distâncias medidas pelos encoders. A largura e
o diâmetro dos módulos também determinam os alvos dos blocos de giro. Calibre
as contagens por volta e o sentido de cada canal no controlador.

## Hub no ESP32-S3 e execução direta

A configuração padrão usa flash de 16 MiB. Confira o tamanho físico em menuconfig antes de gravar. A tabela com o Hub requer pelo menos 8 MiB. Com o ESP-IDF ativo, a partir da raiz do repositório, ajuste a porta e execute

```sh
npm --prefix web ci
npm --prefix web run build
python web/scripts/pack-hub.py
idf.py -C firmware menuconfig
idf.py -C firmware -p COM33 flash
python -m esptool --chip esp32s3 -p COM33 write-flash 0x200000 web/dist/hub.bin
```

Em **Controlador**, use o USB pelo Chrome ou Edge no site HTTPS para configurar o Wi-Fi de 2,4 GHz e consultar o IP e a chave de execução. O controlador usa apenas a rede existente (STA). Para trabalhar sem internet, abra o endereço HTTP da placa na mesma rede e informe a chave em **Programação**. Use apenas em rede de confiança, pois a conexão HTTP local transmite dados sem criptografia. Mantenha a aba ativa durante a execução.

A execução direta aceita blocos e Lua. A biblioteca da placa e o ajuste por Wi-Fi continuam usando a ponte local. Para o site público, o servidor opcional em `server/hub.py` serve `/opt/openrdk/index.html` e o cache offline em `/offline.js`.
