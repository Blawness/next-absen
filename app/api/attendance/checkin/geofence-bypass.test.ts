// app/api/attendance/checkin/geofence-bypass.test.ts
import { UserRole } from "@prisma/client"
import { validateGeofence } from "@/lib/geofence"
import { enforceGeofence, HttpError } from "./services"

jest.mock("next-auth")
jest.mock("@/lib/prisma", () => ({ prisma: {} }))
jest.mock("@/lib/geofence", () => ({
  validateGeofence: jest.fn(),
}))

const mockedValidateGeofence = validateGeofence as jest.Mock

// Somewhere far outside any plausible office radius.
const farAway = {
  latitude: -6.914744,
  longitude: 107.60981,
  address: "Jl. Asia Afrika, Bandung",
  accuracy: 20,
}

const officeFence = {
  config: { center: { latitude: -6.2, longitude: 106.8 }, radius: 100, requireLocation: true },
}

describe("enforceGeofence", () => {
  afterEach(() => {
    jest.clearAllMocks()
  })

  it("lets a driver check in from outside the office without consulting the geofence", async () => {
    await expect(enforceGeofence(farAway, UserRole.driver)).resolves.toBeUndefined()
    expect(mockedValidateGeofence).not.toHaveBeenCalled()
  })

  it("still blocks a regular user at the same coordinates", async () => {
    mockedValidateGeofence.mockResolvedValue({
      ...officeFence,
      withinGeofence: false,
      distance: 120543,
    })

    await expect(enforceGeofence(farAway, UserRole.user)).rejects.toThrow(HttpError)
    await expect(enforceGeofence(farAway, UserRole.user)).rejects.toMatchObject({
      status: 403,
    })
  })

  it("lets a regular user through when they are inside the fence", async () => {
    mockedValidateGeofence.mockResolvedValue({
      ...officeFence,
      withinGeofence: true,
      distance: 12,
    })

    await expect(enforceGeofence(farAway, UserRole.user)).resolves.toBeUndefined()
  })

  it("does not surface the 'office not configured' error to a driver", async () => {
    // validateGeofence throws 500 when requireLocation is on but no office
    // coordinates exist. A driver must never reach that call.
    mockedValidateGeofence.mockRejectedValue(new HttpError("office not configured", 500))

    await expect(enforceGeofence(farAway, UserRole.driver)).resolves.toBeUndefined()
  })
})
