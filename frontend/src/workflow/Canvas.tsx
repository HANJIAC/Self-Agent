import { useRef, useState } from 'react'
import {
  ReactFlow,
  Handle,
  Position,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  useReactFlow,
  ReactFlowProvider,
  type NodeProps,
  type Node,
  type Edge,
} from '@xyflow/react'
import type { Flow, Kind, Link, Step, Progress } from './api'
import { kinds, palette } from './templates'

type CardNode = Node<{ step: Step; state?: string }, 'step'>
function Card({ data: { step: n, state } }: NodeProps<CardNode>) {
  const [, Icon, color, hint] = palette[n.kind]
  const condition = n.kind === 'condition' || n.kind === 'loop'
  const subtitle =
    n.kind === 'llm'
      ? n.model || hint
      : n.kind === 'loop'
        ? '最多 ' + (n.limit ?? 2) + ' 次'
        : n.kind === 'condition'
          ? {
              calls: '判断是否调用工具',
              contains: '包含文本',
              equals: '等于文本',
              nonempty: '文本非空',
            }[n.mode || 'calls']
          : n.kind === 'tools' && n.allowed
            ? n.allowed.length + ' 类工具'
            : n.kind === 'skill'
              ? n.ref || hint
              : n.prompt || hint
  return (
    <div className={'wf-card wf-' + color + ' ' + (state || '')}>
      {n.kind !== 'start' && (
        <Handle
          type="target"
          id="in"
          position={n.kind === 'tools' ? Position.Left : Position.Top}
        />
      )}
      {n.kind === 'llm' && <Handle type="target" id="return" position={Position.Right} />}
      <div className="wf-icon">
        <Icon size={19} />
      </div>
      <div>
        <strong>{n.label || '未命名'}</strong>
        <small>{subtitle}</small>
      </div>
      {condition ? (
        <>
          <Handle type="source" id="yes" position={Position.Right} />
          <span className="wf-yes">{n.kind === 'loop' ? '循环' : '是'}</span>
          <Handle type="source" id="no" position={Position.Bottom} />
          <span className="wf-no">{n.kind === 'loop' ? '退出' : '否'}</span>
        </>
      ) : (
        n.kind !== 'end' && (
          <Handle
            type="source"
            id="next"
            position={n.kind === 'tools' ? Position.Top : Position.Bottom}
          />
        )
      )}
    </div>
  )
}
const nodeTypes = { step: Card }
const WIDTH = 206,
  HEIGHT = 74
type Props = {
  flow: Flow
  change: (flow: Flow) => void
  selected: string
  select: (id: string) => void
  wire: number
  setWire: (idx: number) => void
  progress?: Progress
  locked: boolean
}

function Stage({ flow, change, selected, select, wire, setWire, progress, locked }: Props) {
  const canvas = useRef<HTMLDivElement>(null)
  const { screenToFlowPosition } = useReactFlow()
  const [drag, setDrag] = useState<{ id: string; x: number; y: number }>()
  const [query, search] = useState('')
  const nodes: CardNode[] = flow.nodes.map((step) => ({
    id: step.id,
    type: 'step',
    selected: step.id === selected,
    width: WIDTH,
    height: HEIGHT,
    // 卡片尺寸固定。受控更新时保留尺寸，避免拖动时重置端口测量结果。
    measured: { width: WIDTH, height: HEIGHT },
    data: {
      step,
      state: progress?.events.findLast((v) => v.id === step.id && v.flow === flow.name)?.state,
    },
    position: drag?.id === step.id ? { x: drag.x, y: drag.y } : { x: step.x, y: step.y },
  }))
  const edges: Edge[] = flow.edges.map((link, i) => {
    const back =
      flow.nodes.find((n) => n.id === link.source)?.kind === 'tools' &&
      flow.nodes.find((n) => n.id === link.target)?.kind === 'llm'
    const color = wire === i ? '#008fe3' : link.port === 'yes' ? '#169771' : '#738fa8'
    return {
      id: 'edge-' + i,
      source: link.source,
      target: link.target,
      sourceHandle: link.port,
      targetHandle: back ? 'return' : 'in',
      type: 'smoothstep',
      interactionWidth: 22,
      selected: wire === i,
      style: { stroke: color, strokeWidth: wire === i ? 3 : 1.8 },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 17, height: 17 },
    }
  })
  function add(kind: Kind, left?: number, top?: number) {
    if (locked || !kinds.includes(kind) || flow.nodes.length >= 64) return
    if ((kind === 'start' || kind === 'end') && flow.nodes.some((n) => n.kind === kind)) return
    const rect = canvas.current!.getBoundingClientRect()
    const xy = screenToFlowPosition({
      x: left ?? rect.x + rect.width / 2,
      y: top ?? rect.y + rect.height / 2,
    })
    const x = Math.round(xy.x - WIDTH / 2)
    const center = Math.round(xy.y - HEIGHT / 2)
    let y = center
    for (let offset = 1; left === undefined && offset <= 128; offset++) {
      if (
        !flow.nodes.some((n) => Math.abs(n.x - x) < WIDTH + 12 && Math.abs(n.y - y) < HEIGHT + 16)
      )
        break
      y = center + Math.ceil(offset / 2) * (offset % 2 ? 1 : -1) * 115
    }
    const id = kind + '_' + crypto.randomUUID().slice(0, 8)
    change({ ...flow, nodes: [...flow.nodes, { id, kind, label: palette[kind][0], x, y }] })
    select(id)
  }
  return (
    <>
      <div className="wf-palette">
        <h3>节点库</h3>
        <input
          type="search"
          placeholder="搜索节点"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {['基础', '能力', '逻辑'].map((group, index) => {
          const items = kinds
            .slice([0, 4, 8][index], [4, 8, kinds.length][index])
            .filter((k) => palette[k][0].toLowerCase().includes(query.trim().toLowerCase()))
          return (
            items.length > 0 && (
              <section key={group}>
                <small>{group}</small>
                {items.map((kind) => {
                  const [name, Icon, color, hint] = palette[kind]
                  const disabled =
                    locked ||
                    flow.nodes.length >= 64 ||
                    (['start', 'end'].includes(kind) &&
                      nodes.some((n) => n.data.step.kind === kind))
                  return (
                    <button
                      key={kind}
                      disabled={disabled}
                      draggable={!disabled}
                      title={hint}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-self-node', kind)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      onClick={() => add(kind)}
                    >
                      <Icon className={'wf-' + color} size={17} />
                      {name}
                    </button>
                  )
                })}
              </section>
            )
          )
        })}
      </div>
      <div
        ref={canvas}
        className="wf-stage"
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }}
        onDrop={(e) => {
          e.preventDefault()
          add(e.dataTransfer.getData('application/x-self-node') as Kind, e.clientX, e.clientY)
        }}
      >
        <ReactFlow<CardNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1.12 }}
          minZoom={0.18}
          maxZoom={2}
          deleteKeyCode={null}
          multiSelectionKeyCode={null}
          nodesDraggable={!locked}
          nodesConnectable={!locked}
          elementsSelectable={!locked}
          onNodeClick={(_, n) => select(n.id)}
          onEdgeClick={(_, e) => setWire(Number(e.id.slice(5)))}
          onPaneClick={() => select('')}
          onNodeDragStart={(_, n) => select(n.id)}
          onNodeDrag={(_, n) => setDrag({ id: n.id, ...n.position })}
          onNodeDragStop={(_, n) => {
            setDrag(undefined)
            change({
              ...flow,
              nodes: flow.nodes.map((v) =>
                v.id === n.id
                  ? { ...v, x: Math.round(n.position.x), y: Math.round(n.position.y) }
                  : v,
              ),
            })
          }}
          isValidConnection={(c) => c.source !== c.target && c.sourceHandle !== null}
          onConnect={(c) => {
            const port = (c.sourceHandle || 'next') as Link['port']
            const fan = flow.nodes.find((n) => n.id === c.source)?.kind === 'parallel'
            const keep = flow.edges.filter(
              (l) => l.source !== c.source || l.port !== port || (fan && l.target !== c.target),
            )
            change({ ...flow, edges: [...keep, { source: c.source, target: c.target, port }] })
            select(c.target)
          }}
        >
          <Background color="#bac9d5" gap={18} size={1.1} />
          <Controls showInteractive={false} position="bottom-left" />
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            nodeColor="#6fa6cd"
            maskColor="#edf3f899"
            style={{ width: 135, height: 88 }}
          />
        </ReactFlow>
      </div>
    </>
  )
}

export default function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Stage {...props} />
    </ReactFlowProvider>
  )
}
