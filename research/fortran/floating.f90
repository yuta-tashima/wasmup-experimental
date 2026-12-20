program floating
  implicit none
  real(8) :: total
  integer :: i
  total = 0.0d0
  do i = 1, 6
    total = total + 0.25d0
  end do
  print *, total
end program floating
