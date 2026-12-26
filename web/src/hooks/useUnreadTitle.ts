'use client'

import { useEffect } from 'react'

const COUNT = /^\(\d+\+?\) /

export const titleWithCount = (title: string, count: number) => {
  const plain = title.replace(COUNT, '')
  return count > 0 ? `(${count > 99 ? '99+' : count}) ${plain}` : plain
}

// The number of unread messages in front of the tab's title, on every page. The
// page changes its title by itself when somebody goes to another one, so it is
// put back in front then.
export function useUnreadTitle(count: number) {
  useEffect(() => {
    const show = () => {
      const wanted = titleWithCount(document.title, count)
      if (document.title !== wanted) document.title = wanted
    }
    show()
    if (count === 0) return
    const observer = new MutationObserver(show)
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    return () => {
      observer.disconnect()
      document.title = titleWithCount(document.title, 0)
    }
  }, [count])
}
