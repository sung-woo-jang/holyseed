import { useState } from 'react'
import type { Tool } from '../registry'

function Example() {
  const [count, setCount] = useState(0)
  return (
    <div className="card">
      <p>새 잡기능을 만들 때 복사해서 쓰는 예시 도구예요.</p>
      <button onClick={() => setCount((n) => n + 1)}>눌린 횟수 {count}</button>
    </div>
  )
}

const tool: Tool = {
  id: 'example',
  title: '예시 도구',
  description: '도구를 추가하는 방법을 보여주는 빈 예시',
  icon: '🧩',
  component: Example,
}

export default tool
