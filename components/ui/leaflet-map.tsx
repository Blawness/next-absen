"use client"

import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

// Fix for default markers in Leaflet with Webpack
delete (L.Icon.Default.prototype as L.Icon.Default & { _getIconUrl?: unknown })._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
})

interface LeafletMapProps {
  latitude: number
  longitude: number
  address?: string
}

export default function LeafletMap({
  latitude,
  longitude,
  address
}: LeafletMapProps) {
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<L.Map | null>(null)
  const markerRef = useRef<L.Marker | null>(null)

  // Initialize Map
  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return

    const map = L.map(mapRef.current).setView([latitude, longitude], 15)

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
      // Production sends `Referrer-Policy: same-origin`; OSM serves "Access denied" tiles to requests without a Referer.
      referrerPolicy: 'strict-origin-when-cross-origin',
    }).addTo(map)

    mapInstanceRef.current = map

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove()
        mapInstanceRef.current = null
        markerRef.current = null
      }
    }
  }, []) // Init once

  // Update Marker and View
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map) return

    // Update or Create Marker
    if (markerRef.current) {
      markerRef.current.setLatLng([latitude, longitude])
      map.setView([latitude, longitude], map.getZoom())
    } else {
      const marker = L.marker([latitude, longitude])
        .addTo(map)
        .bindPopup(`Lokasi Anda: ${address || `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`}`)
        .openPopup()

      markerRef.current = marker
    }

    markerRef.current.setPopupContent(
      `Lokasi Anda: ${address || `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`}`
    )
  }, [latitude, longitude, address])

  return (
    <div className="h-full w-full rounded-lg">
      <div ref={mapRef} className="h-full w-full" />
    </div>
  )
}
